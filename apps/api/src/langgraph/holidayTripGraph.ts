import { Annotation, END, START, StateGraph } from "@langchain/langgraph";
import { currentTraceContext, withAgentSpan } from "../telemetry.js";
import { activityAgentNode } from "../nodes/activityAgentNode.js";
import { composeItineraryNode } from "../nodes/composeItineraryNode.js";
import { weatherAgentNode } from "../nodes/weatherAgentNode.js";

const ORCHESTRATOR_AGENT_ID =
  process.env.ORCHESTRATOR_AGENT_ID ?? "holiday-trip-orchestrator";

export type TripRequest = {
  location: string;
  startDate: string;
  days: number;
};

export type WeatherResult = {
  agentId: string;
  trace?: { traceId?: string; spanId?: string };
  location: string;
  summary: string;
  daily: Array<{ day: number; condition: string; temperatureC: number }>;
};

export type ActivityResult = {
  agentId: string;
  trace?: { traceId?: string; spanId?: string };
  location: string;
  items: Array<{ title: string; url: string; snippet: string }>;
};

export type ItineraryItem = {
  day: number;
  date: string;
  weatherCondition: string;
  stops: Array<{
    name: string;
    note: string;
    area?: string;
    mapQuery?: string;
  }>;
  morning: string;
  afternoon: string;
  evening: string;
  weatherTip: string;
};

export const TripState = Annotation.Root({
  location: Annotation<string>,
  startDate: Annotation<string>,
  days: Annotation<number>,
  weather: Annotation<WeatherResult | undefined>,
  activities: Annotation<ActivityResult | undefined>,
  itinerary: Annotation<ItineraryItem[]>({
    reducer: (_left: ItineraryItem[], right: ItineraryItem[]) => right,
    default: (): ItineraryItem[] => [],
  }),
  logs: Annotation<string[]>({
    reducer: (left, right) => left.concat(right),
    default: (): string[] => [],
  }),
});

const graph = new StateGraph(TripState)
  .addNode("weatherAgent", weatherAgentNode)
  .addNode("activityAgent", activityAgentNode)
  .addNode("composeItinerary", composeItineraryNode)
  .addEdge(START, "weatherAgent")
  .addEdge("weatherAgent", "activityAgent")
  .addEdge("activityAgent", "composeItinerary")
  .addEdge("composeItinerary", END)
  .compile();

export async function planHolidayTrip(request: TripRequest) {
  return withAgentSpan(
    "agent.orchestrator.langgraph.invoke",
    ORCHESTRATOR_AGENT_ID,
    {
      "gen_ai.operation.name": "langgraph_orchestration",
      "langgraph.graph.name": "holiday_trip_planner",
      "trip.location": request.location,
      "trip.start_date": request.startDate,
      "trip.days": request.days,
    },
    async () => {
      const finalState = await graph.invoke({
        location: request.location,
        startDate: request.startDate,
        days: request.days,
      });

      return {
        agentId: ORCHESTRATOR_AGENT_ID,
        trace: currentTraceContext(),
        request,
        langGraph: {
          graphName: "holiday_trip_planner",
          nodes: ["weatherAgent", "activityAgent", "composeItinerary"],
          logs: finalState.logs,
        },
        weather: finalState.weather,
        activities: finalState.activities,
        itinerary: finalState.itinerary,
      };
    },
  );
}
