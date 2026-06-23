import "dotenv/config";
import { context, SpanKind, SpanStatusCode, trace } from "@opentelemetry/api";
import { useAzureMonitor } from "@azure/monitor-opentelemetry";

const connectionString = process.env.APPLICATIONINSIGHTS_CONNECTION_STRING;

if (connectionString) {
  useAzureMonitor({
    azureMonitorExporterOptions: { connectionString }
  });
} else {
  console.warn("APPLICATIONINSIGHTS_CONNECTION_STRING is not set. Traces are not exported to Azure Monitor.");
}

export const tracer = trace.getTracer("holiday-trip-langgraph-external-agent-demo", "1.0.0");

export async function withAgentSpan<T>(
  spanName: string,
  agentId: string,
  attributes: Record<string, string | number | boolean | undefined>,
  fn: () => Promise<T>
): Promise<T> {
  return tracer.startActiveSpan(
    spanName,
    {
      kind: SpanKind.INTERNAL,
      attributes: removeUndefined({
        "gen_ai.agent.id": agentId,
        "gen_ai.system": "holiday-trip-planner",
        "service.name": "holiday-trip-langgraph-external-agent-demo",
        ...attributes
      })
    },
    async (span) => {
      try {
        const result = await fn();
        span.setStatus({ code: SpanStatusCode.OK });
        return result;
      } catch (error: any) {
        span.recordException(error);
        span.setStatus({ code: SpanStatusCode.ERROR, message: error?.message ?? "Unknown error" });
        throw error;
      } finally {
        span.end();
      }
    }
  );
}

export function currentTraceContext() {
  const span = trace.getSpan(context.active());
  const spanContext = span?.spanContext();
  return { traceId: spanContext?.traceId, spanId: spanContext?.spanId };
}

function removeUndefined(input: Record<string, string | number | boolean | undefined>) {
  return Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined)) as Record<string, string | number | boolean>;
}
