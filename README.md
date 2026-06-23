# Holiday Trip Planner - LangGraph External Agent Demo for Microsoft Foundry Observability

This sample demonstrates a **LangGraph.js orchestrator** running outside Microsoft Foundry, emitting **OpenTelemetry traces to Azure Application Insights**, and visualizing those traces through **Microsoft Foundry Observability** after registering external agents.

## Use case

A user asks the app to plan a holiday trip.

The **LangGraph orchestrator** coordinates two child agents:

1. **Weather Forecast Agent** - invokes an MCP-style weather tool backed by OpenWeatherMap, or mock data if no key is configured.
2. **Best Things To Do Agent** - invokes an MCP-style search tool backed by Tavily Search API, or mock data if no key is configured.
3. **Itinerary Composer Node** - combines weather and activity results into a day-by-day itinerary.

## LangGraph flow

```text
START
  -> weatherAgent
  -> activityAgent
  -> composeItinerary
  -> END
```

For a production workload, you can change the graph to execute weather and activity nodes in parallel and join before compose. This demo uses a sequential graph to keep the implementation simple and reliable for blog readers.

## Recommended Foundry external agent registration

Register these three external agents in Microsoft Foundry:

```text
holiday-trip-orchestrator
holiday-weather-agent
holiday-activity-agent
```

The runtime emits a single distributed trace with nested spans:

```text
agent.orchestrator.langgraph.invoke
  gen_ai.agent.id = holiday-trip-orchestrator
  langgraph.graph.name = holiday_trip_planner

  └── langgraph.node.weather_agent
      gen_ai.agent.id = holiday-weather-agent
      └── mcp.tool.get_weather_forecast

  └── langgraph.node.activity_agent
      gen_ai.agent.id = holiday-activity-agent
      └── mcp.tool.search_best_things_to_do

  └── langgraph.node.compose_itinerary
      gen_ai.agent.id = holiday-trip-orchestrator
```

## Prerequisites

- Node.js 20+
- PNPM 9+
- Azure Application Insights connected to your Microsoft Foundry project
- Permission to register external agents in Microsoft Foundry
- Reader or Monitoring Reader permission on the connected Application Insights resource

## Setup

```bash
pnpm install
cp .env.example .env
```

Update `.env` with your actual Application Insights connection string.

Optional API keys:

```bash
OPENWEATHER_API_KEY="..."
BING_SEARCH_API_KEY="your-tavily-api-key"
BING_SEARCH_ENDPOINT="https://api.tavily.com/search"

# Optional: compose itinerary with your Foundry model endpoint.
# If these are omitted, deterministic itinerary fallback is used.
FOUNDRY_PROJECT_ENDPOINT="https://your-resource.services.ai.azure.com/api/projects/your-project"
FOUNDRY_API_KEY="..."
FOUNDRY_MODEL="gpt-4.1-mini"
```

If API keys are not configured, the app still runs with deterministic mock data.

## Run locally

```bash
pnpm dev
```

Open:

```text
http://localhost:5173
```

## Run with Docker Compose

```bash
cp .env.example .env
# update .env

docker compose up --build
```

Open:

```text
http://localhost:5173
```

## Validate in Application Insights / Foundry

After submitting a trip request, wait a few minutes and then check:

1. Azure Application Insights -> Transaction Search / Logs.
2. Microsoft Foundry project -> Observability / Traces.
3. Confirm span attributes:

```text
gen_ai.agent.id = holiday-trip-orchestrator
gen_ai.agent.id = holiday-weather-agent
gen_ai.agent.id = holiday-activity-agent
langgraph.graph.name = holiday_trip_planner
```

## Important production notes

- External agent registration is metadata-only. Foundry does not host or invoke this runtime.
- Keep one distributed trace across orchestrator, child agent nodes, and MCP tool calls.
- Register child agents separately if you want independent filtering and evaluation in Foundry.
- Secure secrets using Azure Key Vault or managed identity for production.
- Add authentication and authorization to the API before any public deployment.
