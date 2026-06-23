import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const server = new McpServer({ name: "weather-mcp-server", version: "1.0.0" });

server.tool("get_weather_forecast", { location: z.string(), days: z.number().min(1).max(7) }, async ({ location, days }) => ({
  content: [{ type: "text", text: JSON.stringify({ location, summary: `Demo MCP weather forecast for ${location}`, daily: Array.from({ length: days }).map((_, index) => ({ day: index + 1, condition: "Partly cloudy", temperatureC: 24 + index })) }) }]
}));

const transport = new StdioServerTransport();
await server.connect(transport);
