import type { TripState } from "../langgraph/holidayTripGraph.js";
import { currentTraceContext, tracer, withAgentSpan } from "../telemetry.js";
import { SpanKind, SpanStatusCode } from "@opentelemetry/api";

const WEATHER_AGENT_ID =
  process.env.WEATHER_AGENT_ID ?? "holiday-weather-agent";

type State = typeof TripState.State;

export async function weatherAgentNode(state: State) {
  return withAgentSpan(
    "langgraph.node.weather_agent",
    WEATHER_AGENT_ID,
    {
      "gen_ai.operation.name": "weather_forecast",
      "langgraph.node.name": "weatherAgent",
      "trip.location": state.location,
      "trip.start_date": state.startDate,
      "trip.days": state.days,
    },
    async () => {
      const result = await callWeatherMcpTool(state.location, state.days);
      return {
        weather: {
          agentId: WEATHER_AGENT_ID,
          trace: currentTraceContext(),
          location: state.location,
          summary: result.summary,
          daily: result.daily,
        },
        logs: [`weatherAgent completed for ${state.location}`],
      };
    },
  );
}

async function callWeatherMcpTool(location: string, days: number) {
  return tracer.startActiveSpan(
    "mcp.tool.get_weather_forecast",
    {
      kind: SpanKind.CLIENT,
      attributes: {
        "mcp.server.name": "weather-mcp-server",
        "mcp.tool.name": "get_weather_forecast",
        "trip.location": location,
        "trip.days": days,
      },
    },
    async (span) => {
      try {
        const apiKey = process.env.OPENWEATHER_API_KEY;
        if (!apiKey) {
          const mock = buildMockWeather(location, days);
          span.setAttribute("mcp.tool.mock", true);
          span.setStatus({ code: SpanStatusCode.OK });
          return mock;
        }

        const geoUrl = `https://api.openweathermap.org/geo/1.0/direct?q=${encodeURIComponent(location)}&limit=1&appid=${apiKey}`;
        const geoResponse = await fetch(geoUrl);
        const geo = await geoResponse.json();
        if (!geo?.[0]) {
          const mock = buildMockWeather(location, days);
          span.setAttribute("mcp.tool.mock", true);
          span.setStatus({ code: SpanStatusCode.OK });
          return mock;
        }
        const { lat, lon } = geo[0];

        const forecastUrl = `https://api.openweathermap.org/data/2.5/forecast?lat=${lat}&lon=${lon}&appid=${apiKey}&units=metric`;
        const forecastResponse = await fetch(forecastUrl);
        if (!forecastResponse.ok) {
          const mock = buildMockWeather(location, days);
          span.setAttribute("mcp.tool.mock", true);
          span.setStatus({ code: SpanStatusCode.OK });
          return mock;
        }
        const forecast = await forecastResponse.json();
        const daily = forecast.list
          .slice(0, days)
          .map((item: any, index: number) => ({
            day: index + 1,
            condition: item.weather?.[0]?.description ?? "unknown",
            temperatureC: item.main?.temp,
          }));
        span.setStatus({ code: SpanStatusCode.OK });
        return {
          summary: `Forecast for ${location}: ${daily[0]?.condition ?? "available"}`,
          daily,
        };
      } catch (error: any) {
        span.recordException(error);
        const mock = buildMockWeather(location, days);
        span.setAttribute("mcp.tool.mock", true);
        span.setStatus({ code: SpanStatusCode.OK, message: error?.message });
        return mock;
      } finally {
        span.end();
      }
    },
  );
}

function buildMockWeather(location: string, days: number) {
  return {
    summary: `Demo weather for ${location}: mild weather, suitable for walking.`,
    daily: Array.from({ length: days }).map((_, index) => ({
      day: index + 1,
      condition: index % 2 === 0 ? "Partly cloudy" : "Sunny",
      temperatureC: 24 + index,
    })),
  };
}
