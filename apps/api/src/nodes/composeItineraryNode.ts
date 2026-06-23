import type { TripState } from "../langgraph/holidayTripGraph.js";
import { withAgentSpan } from "../telemetry.js";
import { context, trace } from "@opentelemetry/api";

const ORCHESTRATOR_AGENT_ID =
  process.env.ORCHESTRATOR_AGENT_ID ?? "holiday-trip-orchestrator";

type State = typeof TripState.State;
type ActivityItem = { title: string; url: string; snippet: string };
type PlacePoint = {
  id: string;
  place: string;
  area: string;
  note: string;
  mapQuery: string;
};
type AreaCluster = { area: string; points: PlacePoint[] };
type ItineraryStop = {
  name: string;
  area?: string;
  mapQuery?: string;
  note: string;
};
type DayItinerary = {
  day: number;
  date: string;
  weatherCondition: string;
  stops: ItineraryStop[];
  morning: string;
  afternoon: string;
  evening: string;
  weatherTip: string;
};

type FoundryTokenUsage = {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
};

type FoundryComposeResult = {
  itinerary: DayItinerary[];
  usage?: FoundryTokenUsage;
  model?: string;
};

export async function composeItineraryNode(state: State) {
  return withAgentSpan(
    "langgraph.node.compose_itinerary",
    ORCHESTRATOR_AGENT_ID,
    {
      "gen_ai.operation.name": "compose_itinerary",
      "langgraph.node.name": "composeItinerary",
      "trip.location": state.location,
      "trip.days": state.days,
    },
    async () => {
      const activityItems = state.activities?.items ?? [];
      const clusters = buildAreaClusters(state.location, activityItems);
      const allPoints = clusters.flatMap((cluster) => cluster.points);
      const usedAcrossTrip = new Set<string>();

      const llmResult = await composeWithFoundryModel({
        location: state.location,
        startDate: state.startDate,
        days: state.days,
        weatherDaily: state.weather?.daily ?? [],
        weatherSummary: state.weather?.summary,
        clusters,
      });

      console.log(
        "[composeItineraryNode] Foundry result:",
        llmResult ? "SUCCESS" : "NULL",
        "itinerary length:",
        llmResult?.itinerary?.length,
      );

      if (llmResult?.itinerary && llmResult.itinerary.length === state.days) {
        console.log(
          "[composeItineraryNode] Using Foundry LLM result, usage:",
          llmResult.usage,
        );
        attachFoundryUsageToSpan(llmResult.usage, llmResult.model);

        const usageLog = llmResult.usage
          ? `composeItinerary Foundry usage prompt=${llmResult.usage.promptTokens} completion=${llmResult.usage.completionTokens} total=${llmResult.usage.totalTokens}`
          : "composeItinerary Foundry usage unavailable in response";

        const normalized = normalizeModelItinerary({
          modelDays: llmResult.itinerary,
          location: state.location,
          startDate: state.startDate,
          weatherDaily: state.weather?.daily ?? [],
          weatherSummary: state.weather?.summary,
          clusters,
        });
        return {
          itinerary: normalized,
          logs: ["composeItinerary completed via Foundry LLM", usageLog],
        };
      }

      const itinerary = Array.from({ length: state.days }).map((_, index) => {
        const weatherCondition =
          state.weather?.daily[index]?.condition ?? "Unknown";
        const cluster = clusters[index % Math.max(clusters.length, 1)] ?? {
          area: `${state.location} center`,
          points: [],
        };
        const stops = buildStops(
          state.location,
          cluster,
          allPoints,
          usedAcrossTrip,
          weatherCondition,
          index,
        );

        return {
          day: index + 1,
          date: addDays(state.startDate, index),
          weatherCondition,
          stops,
          morning: stops[0]?.name ?? `${state.location} city center walk`,
          afternoon: stops[1]?.name ?? `${state.location} local market`,
          evening: stops[2]?.name ?? `${state.location} dinner district`,
          weatherTip: buildWeatherTip(
            state.location,
            weatherCondition,
            state.weather?.summary,
            cluster.area,
          ),
        };
      });

      const normalizedHeuristic = normalizeModelItinerary({
        modelDays: itinerary,
        location: state.location,
        startDate: state.startDate,
        weatherDaily: state.weather?.daily ?? [],
        weatherSummary: state.weather?.summary,
        clusters,
      });

      console.log(
        "[composeItineraryNode] Using deterministic fallback (no valid LLM result)",
      );
      return {
        itinerary: normalizedHeuristic,
        logs: ["composeItinerary completed via deterministic fallback"],
      };
    },
  );
}

async function composeWithFoundryModel(input: {
  location: string;
  startDate: string;
  days: number;
  weatherDaily: Array<{ day: number; condition: string; temperatureC: number }>;
  weatherSummary?: string;
  clusters: AreaCluster[];
}): Promise<FoundryComposeResult | null> {
  console.log(
    "[composeWithFoundryModel] Starting Foundry LLM call for location:",
    input.location,
  );

  const endpoint = process.env.FOUNDRY_PROJECT_ENDPOINT?.trim();
  const apiKey = process.env.FOUNDRY_API_KEY?.trim();
  const modelName = process.env.FOUNDRY_MODEL?.trim() || "gpt-4.1-mini";

  console.log(
    "[composeWithFoundryModel] Config check - endpoint:",
    endpoint ? "SET" : "MISSING",
    "apiKey:",
    apiKey ? "SET" : "MISSING",
    "model:",
    modelName,
  );

  if (!endpoint || !apiKey) {
    console.warn(
      "[composeWithFoundryModel] Skipping Foundry LLM: endpoint or apiKey not configured",
    );
    return null;
  }

  const normalizedEndpoint = endpoint.replace(/\/$/, "");
  const apiVersionRaw =
    process.env.FOUNDRY_API_VERSION !== undefined
      ? process.env.FOUNDRY_API_VERSION.trim()
      : "2024-08-01-preview";
  const apiVersion = apiVersionRaw === "none" ? "" : apiVersionRaw;
  const url = `${normalizedEndpoint}/chat/completions${apiVersion ? `?api-version=${apiVersion}` : ""}`;
  console.log(
    "[composeWithFoundryModel] Constructed URL:",
    url,
    "apiVersion:",
    apiVersion || "(none)",
  );

  const systemPrompt = [
    "You are a trip planner that must return strict JSON only.",
    "Rules:",
    "1) Recommend places that are nearby each other for each day (same or adjacent neighborhood).",
    "2) Never duplicate the same place name across the entire itinerary.",
    "3) Adapt stops to weather: indoor-heavy when rainy/stormy/snowy, outdoor mix when clear.",
    "4) Output exactly one object with key itinerary as an array of day objects.",
    "Day object schema:",
    "{ day, date, weatherCondition, weatherTip, morning, afternoon, evening, stops:[{name, area, note, mapQuery}] }",
    "Keep each day to 3 or 4 stops.",
  ].join("\n");

  const userPayload = {
    location: input.location,
    startDate: input.startDate,
    days: input.days,
    weatherSummary: input.weatherSummary,
    weatherDaily: input.weatherDaily,
    clusters: input.clusters.map((cluster) => ({
      area: cluster.area,
      points: cluster.points.map((point) => ({
        place: point.place,
        mapQuery: point.mapQuery,
        note: point.note,
      })),
    })),
  };

  try {
    console.log(
      "[composeWithFoundryModel] Sending request to Foundry endpoint with model:",
      modelName,
    );

    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "api-key": apiKey,
      },
      body: JSON.stringify({
        model: modelName,
        temperature: 0.2,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: systemPrompt },
          {
            role: "user",
            content: `Create itinerary from this input JSON:\n${JSON.stringify(userPayload)}`,
          },
        ],
      }),
    });

    console.log(
      "[composeWithFoundryModel] Response received - status:",
      response.status,
      "ok:",
      response.ok,
    );

    if (!response.ok) {
      const errorText = await response.text();
      console.error(
        `[composeWithFoundryModel] Foundry call failed: ${response.status} ${response.statusText}`,
        "Body:",
        errorText.slice(0, 200),
      );
      return null;
    }

    const data = (await response.json()) as any;
    console.log(
      "[composeWithFoundryModel] Response parsed - has choices:",
      !!data?.choices,
      "choices length:",
      data?.choices?.length,
      "has usage:",
      !!data?.usage,
    );

    const content = data?.choices?.[0]?.message?.content;
    if (!content || typeof content !== "string") {
      console.warn(
        "[composeWithFoundryModel] No valid content in response choices",
      );
      return null;
    }

    console.log("[composeWithFoundryModel] Content extracted, parsing JSON...");
    const parsed = JSON.parse(content);
    if (!Array.isArray(parsed?.itinerary)) {
      console.warn(
        "[composeWithFoundryModel] Parsed content does not contain itinerary array",
      );
      return null;
    }

    console.log(
      "[composeWithFoundryModel] Successfully parsed itinerary with",
      parsed.itinerary.length,
      "days, usage:",
      data?.usage,
    );
    return {
      itinerary: parsed.itinerary as DayItinerary[],
      usage: extractFoundryUsage(data?.usage),
      model: (data?.model as string | undefined) ?? modelName,
    };
  } catch (error) {
    console.error(
      "[composeWithFoundryModel] Exception occurred, falling back.",
      error instanceof Error ? error.message : String(error),
    );
    return null;
  }
}

function extractFoundryUsage(usage: any): FoundryTokenUsage | undefined {
  if (!usage || typeof usage !== "object") {
    return undefined;
  }

  const promptTokens = toTokenNumber(usage.prompt_tokens ?? usage.input_tokens);
  const completionTokens = toTokenNumber(
    usage.completion_tokens ?? usage.output_tokens,
  );
  const totalTokens = toTokenNumber(usage.total_tokens);

  if (
    promptTokens === undefined &&
    completionTokens === undefined &&
    totalTokens === undefined
  ) {
    return undefined;
  }

  const safePrompt = promptTokens ?? 0;
  const safeCompletion = completionTokens ?? 0;
  return {
    promptTokens: safePrompt,
    completionTokens: safeCompletion,
    totalTokens: totalTokens ?? safePrompt + safeCompletion,
  };
}

function toTokenNumber(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return undefined;
  }
  return Math.max(0, Math.floor(value));
}

function attachFoundryUsageToSpan(
  usage: FoundryTokenUsage | undefined,
  model: string | undefined,
) {
  const span = trace.getSpan(context.active());
  if (!span) {
    return;
  }

  if (model) {
    span.setAttribute("gen_ai.response.model", model);
  }

  if (!usage) {
    return;
  }

  span.setAttributes({
    "gen_ai.usage.input_tokens": usage.promptTokens,
    "gen_ai.usage.output_tokens": usage.completionTokens,
    "gen_ai.usage.total_tokens": usage.totalTokens,
  });
}

function normalizeModelItinerary(input: {
  modelDays: DayItinerary[];
  location: string;
  startDate: string;
  weatherDaily: Array<{ day: number; condition: string; temperatureC: number }>;
  weatherSummary?: string;
  clusters: AreaCluster[];
}) {
  const usedNames = new Set<string>();
  const allPoints = input.clusters.flatMap((cluster) => cluster.points);

  return input.modelDays.map((modelDay, index) => {
    const weatherCondition =
      input.weatherDaily[index]?.condition ??
      modelDay.weatherCondition ??
      "Unknown";
    const isIndoorWeather = /rain|storm|thunder|snow|drizzle/i.test(
      weatherCondition,
    );
    const maxStops = isIndoorWeather ? 3 : 4;
    const preferredCluster = input.clusters[
      index % Math.max(input.clusters.length, 1)
    ] ?? {
      area: `${input.location} center`,
      points: [],
    };

    const normalizedStops: ItineraryStop[] = [];
    const rawStops = Array.isArray(modelDay.stops) ? modelDay.stops : [];

    for (const stop of rawStops) {
      if (normalizedStops.length >= maxStops) break;
      const name = (stop?.name ?? "").trim();
      if (!name) continue;
      const key = normalizeName(name);
      if (usedNames.has(key)) continue;
      usedNames.add(key);
      normalizedStops.push({
        name,
        area:
          (stop?.area ?? preferredCluster.area)?.trim() ||
          preferredCluster.area,
        mapQuery:
          (
            stop?.mapQuery ??
            `${name}, ${preferredCluster.area}, ${input.location}`
          )?.trim() || `${name}, ${preferredCluster.area}, ${input.location}`,
        note:
          (stop?.note ?? fallbackNoteForWeather(isIndoorWeather)).trim() ||
          fallbackNoteForWeather(isIndoorWeather),
      });
    }

    for (const point of rotate(allPoints, index)) {
      if (normalizedStops.length >= maxStops) break;
      const key = normalizeName(point.place);
      if (usedNames.has(key)) continue;
      usedNames.add(key);
      normalizedStops.push({
        name: point.place,
        area: point.area,
        mapQuery: point.mapQuery,
        note: point.note || fallbackNoteForWeather(isIndoorWeather),
      });
    }

    while (normalizedStops.length < maxStops) {
      const fallbackName = buildFallbackStopName(
        input.location,
        preferredCluster.area,
        index,
        normalizedStops.length,
        isIndoorWeather,
      );
      const key = normalizeName(fallbackName);
      if (usedNames.has(key)) {
        const alt = `${fallbackName} ${index + 1}-${normalizedStops.length + 1}`;
        usedNames.add(normalizeName(alt));
        normalizedStops.push({
          name: alt,
          area: preferredCluster.area,
          mapQuery: `${alt}, ${input.location}`,
          note: fallbackNoteForWeather(isIndoorWeather),
        });
      } else {
        usedNames.add(key);
        normalizedStops.push({
          name: fallbackName,
          area: preferredCluster.area,
          mapQuery: `${fallbackName}, ${input.location}`,
          note: fallbackNoteForWeather(isIndoorWeather),
        });
      }
    }

    return {
      day: index + 1,
      date: addDays(input.startDate, index),
      weatherCondition,
      stops: normalizedStops,
      morning: normalizedStops[0]?.name ?? `${input.location} city center walk`,
      afternoon: normalizedStops[1]?.name ?? `${input.location} local market`,
      evening: normalizedStops[2]?.name ?? `${input.location} dinner district`,
      weatherTip: buildWeatherTip(
        input.location,
        weatherCondition,
        input.weatherSummary,
        preferredCluster.area,
      ),
    };
  });
}

function normalizeName(name: string) {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function fallbackNoteForWeather(isIndoorWeather: boolean) {
  return isIndoorWeather
    ? "Indoor-friendly stop selected for wet/cold weather conditions."
    : "Walk-friendly stop selected for clear or mild weather conditions.";
}

function addDays(dateText: string, days: number) {
  const date = new Date(dateText);
  date.setDate(date.getDate() + days);
  return date.toISOString().slice(0, 10);
}

function buildStops(
  location: string,
  primaryCluster: AreaCluster,
  allPoints: PlacePoint[],
  usedAcrossTrip: Set<string>,
  weatherCondition?: string,
  dayIndex = 0,
) {
  const isIndoorWeather = /rain|storm|thunder|snow|drizzle/i.test(
    weatherCondition ?? "",
  );
  const count = isIndoorWeather ? 3 : 4;
  const candidatePool = rotate(primaryCluster.points, dayIndex).filter(
    (point) => !usedAcrossTrip.has(point.id),
  );

  for (const point of rotate(allPoints, dayIndex)) {
    if (candidatePool.length >= count) break;
    if (usedAcrossTrip.has(point.id)) continue;
    if (candidatePool.some((candidate) => candidate.id === point.id)) continue;
    candidatePool.push(point);
  }

  for (const point of rotate(primaryCluster.points, dayIndex + 1)) {
    if (candidatePool.length >= count) break;
    if (candidatePool.some((candidate) => candidate.id === point.id)) continue;
    candidatePool.push(point);
  }

  const selected = candidatePool.slice(0, count);
  selected.forEach((point) => usedAcrossTrip.add(point.id));

  const stops = selected.map((point) => ({
    name: point.place,
    area: point.area,
    mapQuery: point.mapQuery,
    note: point.note,
  }));

  while (stops.length < count) {
    const fallbackName = buildFallbackStopName(
      location,
      primaryCluster.area,
      dayIndex,
      stops.length,
      isIndoorWeather,
    );
    stops.push({
      name: fallbackName,
      area: primaryCluster.area,
      mapQuery: `${fallbackName}, ${location}`,
      note: isIndoorWeather
        ? "Indoor-friendly backup close to the same area cluster."
        : "Easy nearby stop to reduce transfer time between highlights.",
    });
  }

  return stops;
}

function rotate<T>(items: T[], step: number) {
  if (items.length === 0) return [];
  const normalized = ((step % items.length) + items.length) % items.length;
  return items.map((_, idx) => items[(idx + normalized) % items.length]);
}

function buildAreaClusters(location: string, activityItems: ActivityItem[]) {
  const grouped = new Map<string, PlacePoint[]>();

  for (const item of activityItems) {
    const parsed = parseActivityPoint(location, item);
    const existing = grouped.get(parsed.area) ?? [];
    if (!existing.some((entry) => entry.id === parsed.id)) {
      existing.push(parsed);
      grouped.set(parsed.area, existing);
    }
  }

  const clusters = Array.from(grouped.entries())
    .map(([area, points]) => ({ area, points }))
    .sort((left, right) => right.points.length - left.points.length);

  if (clusters.length > 0) {
    return clusters;
  }

  const area = `${location} center`;
  return [
    {
      area,
      points: [
        {
          id: `${area.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-0`,
          place: area,
          area,
          note: "Area-level placeholder selected because activity data was limited.",
          mapQuery: `${area}, ${location}`,
        },
      ],
    },
  ];
}

function parseActivityPoint(
  location: string,
  activity: ActivityItem,
): PlacePoint {
  const title = activity.title.trim();
  const areaMatch = title.match(/\(([^)]+)\)/);
  const detectedArea = areaMatch?.[1]?.trim();
  const place = title.replace(/\s*\([^)]*\)\s*/g, "").trim();
  const area =
    detectedArea ||
    inferAreaFromText(location, activity) ||
    `${location} center`;
  const id = place.toLowerCase().replace(/[^a-z0-9]+/gi, "-");

  return {
    id,
    place,
    area,
    note: activity.snippet,
    mapQuery: `${place}, ${area}, ${location}`,
  };
}

function inferAreaFromText(location: string, activity: ActivityItem) {
  const text = `${activity.title} ${activity.snippet}`.toLowerCase();

  // Prefer explicit neighborhood cues from text like "in X", "near X", or "X district".
  const patterns = [
    /\bin\s+([a-z0-9\-\s]{3,40}?)(?:[,.]|\s+for\b|\s+with\b|$)/i,
    /\bnear\s+([a-z0-9\-\s]{3,40}?)(?:[,.]|\s+for\b|\s+with\b|$)/i,
    /\b([a-z0-9\-\s]{3,30})\s+district\b/i,
    /\b([a-z0-9\-\s]{3,30})\s+neighborhood\b/i,
  ];

  for (const pattern of patterns) {
    const match = text.match(pattern);
    const raw = match?.[1]?.trim();
    if (!raw) continue;
    if (raw.includes(location.toLowerCase())) continue;
    const cleaned = raw
      .replace(/[^a-z0-9\-\s]/gi, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (!cleaned || cleaned.length < 3) continue;
    return cleaned
      .split(" ")
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join(" ");
  }

  return undefined;
}

function buildFallbackStopName(
  location: string,
  area: string,
  dayIndex: number,
  stopIndex: number,
  isIndoorWeather: boolean,
) {
  const outdoor = [
    `${area} heritage lane walk`,
    `${area} local dessert break`,
    `${area} evening food street`,
    `${area} skyline viewpoint`,
  ];
  const indoor = [
    `${area} covered arcade`,
    `${area} specialty market`,
    `${area} gallery and cafe stop`,
    `${area} cultural center visit`,
  ];

  const options = isIndoorWeather ? indoor : outdoor;
  const pick = options[(dayIndex + stopIndex) % options.length];
  return pick.replace(/^\s*-\s*/, "") || `${location} central stop`;
}

function buildWeatherTip(
  location: string,
  weatherCondition?: string,
  summary?: string,
  clusterArea?: string,
) {
  const areaText = clusterArea ? ` around ${clusterArea}` : "";

  if (!weatherCondition) {
    return summary ?? `Check the forecast for ${location} before leaving.`;
  }

  if (/rain|storm|thunder|snow|drizzle/i.test(weatherCondition)) {
    return `${weatherCondition} expected in ${location}${areaText}; prioritize covered attractions and shorten outdoor transfers.`;
  }

  return `${weatherCondition} expected in ${location}${areaText}; keep stops close to reduce transfer time.`;
}
