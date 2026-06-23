import { useEffect, useMemo, useState } from "react";

type TripResult = {
  agentId: string;
  trace?: { traceId?: string; spanId?: string };
  request: { location: string; startDate: string; days: number };
  langGraph?: { graphName: string; nodes: string[]; logs: string[] };
  weather: any;
  activities: { items: { title: string; url: string; snippet: string }[] };
  itinerary: Array<{
    day: number;
    date: string;
    weatherCondition: string;
    weatherTip: string;
    morning: string;
    afternoon: string;
    evening: string;
    stops: Array<{
      name: string;
      note: string;
      area?: string;
      mapQuery?: string;
    }>;
  }>;
};

type MapPoint = {
  name: string;
  area: string;
  query: string;
};

export default function App() {
  const [location, setLocation] = useState("Tokyo");
  const [startDate, setStartDate] = useState("2026-07-01");
  const [days, setDays] = useState(3);
  const [result, setResult] = useState<TripResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedDayIndex, setSelectedDayIndex] = useState(0);
  const [selectedMapPointIndex, setSelectedMapPointIndex] = useState(0);
  const [mapPoints, setMapPoints] = useState<MapPoint[]>([]);
  const [mapStatus, setMapStatus] = useState(
    "Pick a trip day to load map points.",
  );

  async function postPlanTrip(body: {
    location: string;
    startDate: string;
    days: number;
  }) {
    const configuredBase = (
      import.meta.env.VITE_API_BASE_URL as string | undefined
    )?.trim();
    const primaryUrl = `${configuredBase ?? ""}/api/plan-trip`;

    const primaryResponse = await fetch(primaryUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

    // In some local/container setups, the web server handles /api but does not proxy.
    // Retry against the API port directly if we received a 404 on the relative endpoint.
    if (primaryResponse.status === 404 && !configuredBase) {
      return fetch("http://localhost:3101/api/plan-trip", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    }

    return primaryResponse;
  }

  async function submit() {
    setLoading(true);
    setError(null);
    setResult(null);
    try {
      const response = await postPlanTrip({ location, startDate, days });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "Request failed");
      setResult(data);
      setSelectedDayIndex(0);
    } catch (err: any) {
      setError(err?.message ?? "Unknown error");
    } finally {
      setLoading(false);
    }
  }

  const selectedDay = useMemo(() => {
    if (!result?.itinerary?.length) return null;
    return (
      result.itinerary[
        Math.min(selectedDayIndex, result.itinerary.length - 1)
      ] ?? null
    );
  }, [result, selectedDayIndex]);

  useEffect(() => {
    if (!result || !selectedDay) {
      setMapPoints([]);
      setMapStatus("Pick a trip day to load map points.");
      setSelectedMapPointIndex(0);
      return;
    }

    const points: MapPoint[] = selectedDay.stops.slice(0, 8).map((stop) => ({
      name: stop.name,
      area: stop.area ?? "Local area",
      query:
        stop.mapQuery?.trim() || `${stop.name}, ${result.request.location}`,
    }));

    setMapPoints(points);
    setSelectedMapPointIndex(0);

    if (points.length === 0) {
      setMapStatus(
        "Could not map stops for this day. Try another day or city name format.",
      );
      return;
    }

    setMapStatus(`Showing ${points.length} stops for Day ${selectedDay.day}.`);
  }, [result, selectedDay]);

  const activeMapPoint =
    mapPoints[
      Math.min(selectedMapPointIndex, Math.max(mapPoints.length - 1, 0))
    ];
  const mapEmbedUrl = activeMapPoint
    ? buildGoogleMapsEmbedUrl(activeMapPoint.query)
    : null;
  const dayDirectionsUrl =
    result && selectedDay && mapPoints.length >= 2
      ? buildGoogleDirectionsUrl(result.request.location, mapPoints)
      : null;

  const featureItems = [
    "13 Landing Pages for Desktop and Mobile",
    "10+ Extra Sections",
    "100+ components and variants",
    "250+ global design styles",
  ];

  return (
    <main className="page">
      <section className="planner-shell">
        <div className="planner-head">
          <p className="eyebrow">
            Microsoft Foundry Observerability with LangGraph Showcase
          </p>
          <h2>Holiday Trip Planner</h2>
          <p>
            Plan day-by-day routes with weather-aware suggestions and map-ready
            stops.
          </p>
        </div>

        <section className="card form-card">
          <label>
            Location
            <input
              value={location}
              onChange={(e) => setLocation(e.target.value)}
            />
          </label>
          <label>
            Start date
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
            />
          </label>
          <label>
            Days
            <input
              type="number"
              min={1}
              max={7}
              value={days}
              onChange={(e) => setDays(Number(e.target.value))}
            />
          </label>
          <button onClick={submit} disabled={loading}>
            {loading ? "Planning with LangGraph..." : "Plan holiday trip"}
          </button>
        </section>
      </section>

      {error && <section className="card error">{error}</section>}

      {result && (
        <section className="results">
          <div className="card">
            <h2>Generated Itinerary</h2>
            <div
              className="day-tabs"
              role="tablist"
              aria-label="Itinerary days"
            >
              {result.itinerary.map((day, index) => (
                <button
                  key={day.day}
                  type="button"
                  className={
                    index === selectedDayIndex ? "day-tab active" : "day-tab"
                  }
                  onClick={() => setSelectedDayIndex(index)}
                >
                  Day {day.day}
                </button>
              ))}
            </div>

            <div className="itinerary-map-layout">
              <div className="itinerary-list">
                {selectedDay && (
                  <article className="itinerary-day" key={selectedDay.day}>
                    <h3>
                      Day {selectedDay.day} - {selectedDay.date}
                    </h3>
                    <p className="itinerary-weather">
                      Weather: {selectedDay.weatherCondition}
                    </p>
                    <p>{selectedDay.weatherTip}</p>
                    <ol>
                      {selectedDay.stops.map((stop, stopIndex) => (
                        <li key={`${stop.name}-${stopIndex}`}>
                          <strong>{stop.name}</strong>
                          {stop.area && (
                            <span className="stop-area">{stop.area}</span>
                          )}
                          <p>{stop.note}</p>
                        </li>
                      ))}
                    </ol>
                  </article>
                )}
              </div>

              <aside className="map-panel" aria-live="polite">
                <h3>Nearby Stops Map</h3>
                <p className="map-status">{mapStatus}</p>
                {mapEmbedUrl ? (
                  <iframe
                    className="map-iframe"
                    title="Google Maps"
                    loading="lazy"
                    referrerPolicy="no-referrer-when-downgrade"
                    src={mapEmbedUrl}
                  />
                ) : (
                  <div className="map-placeholder">
                    Map markers will appear here.
                  </div>
                )}

                {dayDirectionsUrl && (
                  <p className="map-actions">
                    <a href={dayDirectionsUrl} target="_blank" rel="noreferrer">
                      Open day route in Google Maps
                    </a>
                  </p>
                )}

                {mapPoints.length > 0 && (
                  <ul className="map-point-list">
                    {mapPoints.map((point, idx) => (
                      <li key={`${point.name}-${idx}`}>
                        <button
                          type="button"
                          className={
                            idx === selectedMapPointIndex
                              ? "map-point-btn active"
                              : "map-point-btn"
                          }
                          onClick={() => setSelectedMapPointIndex(idx)}
                        >
                          <strong>
                            {idx + 1}. {point.name}
                          </strong>
                          <span>{point.area}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </aside>
            </div>
          </div>
        </section>
      )}
    </main>
  );
}

function buildGoogleMapsEmbedUrl(query: string) {
  return `https://maps.google.com/maps?q=${encodeURIComponent(query)}&t=&z=14&ie=UTF8&iwloc=&output=embed`;
}

function buildGoogleDirectionsUrl(location: string, points: MapPoint[]) {
  const queries = points.map((point) => point.query);
  const origin = queries[0] ?? location;
  const destination = queries[queries.length - 1] ?? location;
  const waypointQueries = queries.slice(1, -1);
  const waypoints = waypointQueries.length
    ? `&waypoints=${encodeURIComponent(waypointQueries.join("|"))}`
    : "";

  return `https://www.google.com/maps/dir/?api=1&travelmode=transit&origin=${encodeURIComponent(origin)}&destination=${encodeURIComponent(destination)}${waypoints}`;
}
