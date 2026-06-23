import { SpanKind, SpanStatusCode } from "@opentelemetry/api";
import type { TripState } from "../langgraph/holidayTripGraph.js";
import { currentTraceContext, tracer, withAgentSpan } from "../telemetry.js";

const ACTIVITY_AGENT_ID =
  process.env.ACTIVITY_AGENT_ID ?? "holiday-activity-agent";

type State = typeof TripState.State;

export async function activityAgentNode(state: State) {
  return withAgentSpan(
    "langgraph.node.activity_agent",
    ACTIVITY_AGENT_ID,
    {
      "gen_ai.operation.name": "search_things_to_do",
      "langgraph.node.name": "activityAgent",
      "trip.location": state.location,
    },
    async () => {
      const result = await callSearchMcpTool(state.location);
      return {
        activities: {
          agentId: ACTIVITY_AGENT_ID,
          trace: currentTraceContext(),
          location: state.location,
          items: result.items,
        },
        logs: [`activityAgent completed for ${state.location}`],
      };
    },
  );
}

async function callSearchMcpTool(location: string) {
  return tracer.startActiveSpan(
    "mcp.tool.search_best_things_to_do",
    {
      kind: SpanKind.CLIENT,
      attributes: {
        "mcp.server.name": "search-mcp-server",
        "mcp.tool.name": "search_best_things_to_do",
        "trip.location": location,
      },
    },
    async (span) => {
      try {
        const apiKey = process.env.BING_SEARCH_API_KEY;
        const endpoint = process.env.BING_SEARCH_ENDPOINT;
        if (!apiKey || !endpoint) {
          const mock = buildMockActivities(location);
          span.setAttribute("mcp.tool.mock", true);
          span.setStatus({ code: SpanStatusCode.OK });
          return mock;
        }

        const query = `specific places to visit in ${location} with attraction names and neighborhoods`;
        console.log(`[Search API] Calling ${endpoint} with query: ${query}`);

        let response: Response;
        try {
          response = await fetch(endpoint, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              api_key: apiKey,
              query: query,
              include_answer: true,
            }),
          });
        } catch (sslError: any) {
          if (sslError?.cause?.code === "SELF_SIGNED_CERT_IN_CHAIN") {
            console.warn(
              "[Search API] SSL certificate error, retrying with verification disabled",
            );
            const oldRejectUnauth = process.env.NODE_TLS_REJECT_UNAUTHORIZED;
            process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
            try {
              response = await fetch(endpoint, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  api_key: apiKey,
                  query: query,
                  include_answer: true,
                }),
              });
            } finally {
              process.env.NODE_TLS_REJECT_UNAUTHORIZED = oldRejectUnauth;
            }
          } else {
            throw sslError;
          }
        }

        console.log(`[Search API] Response status: ${response.status}`);
        if (!response.ok)
          throw new Error(`Search API failed: ${response.status}`);
        const data = await response.json();
        console.log(`[Search API] Results count: ${data.results?.length ?? 0}`);
        span.setStatus({ code: SpanStatusCode.OK });
        return {
          items:
            data.results?.map((item: any) => ({
              title: item.title,
              url: item.url,
              snippet: item.content ?? item.snippet ?? "Search result",
            })) ?? [],
        };
      } catch (error: any) {
        span.recordException(error);
        const mock = buildMockActivities(location);
        span.setAttribute("mcp.tool.mock", true);
        span.setStatus({ code: SpanStatusCode.OK, message: error?.message });
        return mock;
      } finally {
        span.end();
      }
    },
  );
}

function buildMockActivities(location: string) {
  const normalizedLocation = location.trim().toLowerCase();
  const curatedByLocation: Record<
    string,
    Array<{ title: string; url: string; snippet: string }>
  > = {
    tokyo: [
      {
        title: "Senso-ji Temple (Asakusa)",
        url: "https://www.google.com/maps/search/Senso-ji+Temple+Asakusa",
        snippet:
          "Start in historic Asakusa; visit the temple grounds and Nakamise Street for snacks and souvenirs.",
      },
      {
        title: "Meiji Jingu + Yoyogi Park (Harajuku)",
        url: "https://www.google.com/maps/search/Meiji+Jingu+Harajuku",
        snippet:
          "A calm shrine walk and forested paths, then Harajuku/Omotesando for cafes and shopping.",
      },
      {
        title: "teamLab Planets TOKYO (Toyosu)",
        url: "https://www.google.com/maps/search/teamLab+Planets+TOKYO",
        snippet:
          "Immersive digital art museum; great indoor option and easy to pair with Odaiba waterfront views.",
      },
    ],
    kyoto: [
      {
        title: "Fushimi Inari Taisha",
        url: "https://www.google.com/maps/search/Fushimi+Inari+Taisha",
        snippet:
          "Iconic torii gate trails; best visited early morning for cooler weather and lighter crowds.",
      },
      {
        title: "Kiyomizu-dera + Sannenzaka",
        url: "https://www.google.com/maps/search/Kiyomizu-dera",
        snippet:
          "Classic temple district with preserved streets, teahouses, and city viewpoints.",
      },
      {
        title: "Arashiyama Bamboo Grove + Tenryu-ji",
        url: "https://www.google.com/maps/search/Arashiyama+Bamboo+Grove",
        snippet:
          "Scenic west Kyoto route with bamboo paths, riverside strolls, and temple gardens.",
      },
    ],
    osaka: [
      {
        title: "Osaka Castle Park",
        url: "https://www.google.com/maps/search/Osaka+Castle+Park",
        snippet:
          "Large historic park and museum; works well as a morning anchor stop.",
      },
      {
        title: "Dotonbori + Hozenji Yokocho",
        url: "https://www.google.com/maps/search/Dotonbori",
        snippet:
          "Signature Osaka food-and-neon district for evening street-food exploration.",
      },
      {
        title: "Shinsekai + Tsutenkaku",
        url: "https://www.google.com/maps/search/Shinsekai+Tsutenkaku",
        snippet:
          "Retro neighborhood atmosphere with casual eateries and local character.",
      },
    ],
    paris: [
      {
        title: "Louvre Museum",
        url: "https://www.google.com/maps/search/Louvre+Museum",
        snippet:
          "Major art collections; reserve timed tickets and pair with a Tuileries Garden walk.",
      },
      {
        title: "Montmartre + Sacre-Coeur",
        url: "https://www.google.com/maps/search/Sacre-Coeur+Montmartre",
        snippet: "Hilltop basilica, artist streets, and broad city panoramas.",
      },
      {
        title: "Seine Riverside + Eiffel Tower",
        url: "https://www.google.com/maps/search/Eiffel+Tower",
        snippet:
          "Easy sunset route with river viewpoints and classic Paris landmarks.",
      },
    ],
    london: [
      {
        title: "British Museum",
        url: "https://www.google.com/maps/search/British+Museum",
        snippet:
          "Excellent indoor half-day stop with world-history collections.",
      },
      {
        title: "Westminster Abbey + Big Ben",
        url: "https://www.google.com/maps/search/Westminster+Abbey",
        snippet:
          "Compact landmark area ideal for first-day orientation photos and short walks.",
      },
      {
        title: "Borough Market + South Bank",
        url: "https://www.google.com/maps/search/Borough+Market",
        snippet:
          "Food-focused route with riverside walking and nearby Tate Modern options.",
      },
    ],
    newyork: [
      {
        title: "Central Park (Bethesda Terrace to The Mall)",
        url: "https://www.google.com/maps/search/Central+Park+Bethesda+Terrace",
        snippet:
          "Flexible walking segment with iconic NYC viewpoints and easy rest breaks.",
      },
      {
        title: "Metropolitan Museum of Art",
        url: "https://www.google.com/maps/search/Metropolitan+Museum+of+Art",
        snippet:
          "Strong indoor anchor stop with broad collections and nearby park access.",
      },
      {
        title: "DUMBO + Brooklyn Bridge Park",
        url: "https://www.google.com/maps/search/DUMBO+Brooklyn+Bridge+Park",
        snippet:
          "Best for skyline photos, casual food, and a low-stress evening stroll.",
      },
    ],
  };

  const compactKey = normalizedLocation.replace(/\s+/g, "");
  const curatedItems =
    curatedByLocation[normalizedLocation] ?? curatedByLocation[compactKey];

  if (curatedItems) {
    return { items: curatedItems };
  }

  return {
    items: [
      {
        title: `${location} Old Town / Historic Center`,
        url: `https://www.google.com/maps/search/${encodeURIComponent(location)}+old+town+historic+center`,
        snippet:
          "Walkable heritage district with landmark buildings, local cafes, and orientation-friendly streets.",
      },
      {
        title: `${location} Central Market / Food Hall`,
        url: `https://www.google.com/maps/search/${encodeURIComponent(location)}+central+market+food+hall`,
        snippet:
          "Good lunch/evening anchor with regional food stalls and short nearby walking routes.",
      },
      {
        title: `${location} Main Museum / Art District`,
        url: `https://www.google.com/maps/search/${encodeURIComponent(location)}+main+museum+art+district`,
        snippet:
          "Reliable indoor option for weather changes and a low-stress half-day visit.",
      },
    ],
  };
}
