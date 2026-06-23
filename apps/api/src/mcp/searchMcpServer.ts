import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const server = new McpServer({ name: "search-mcp-server", version: "1.0.0" });

server.tool(
  "search_best_things_to_do",
  { location: z.string() },
  async ({ location }) => ({
    content: [
      {
        type: "text",
        text: JSON.stringify({
          location,
          items: [
            {
              title: `Popular activities in ${location}`,
              url: "https://mcp.tavily.com",
              snippet: "Demo MCP search result",
            },
          ],
        }),
      },
    ],
  }),
);

const transport = new StdioServerTransport();
await server.connect(transport);
