import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";

// Intentional protocol violation: writing ANSI banner text to stdout before JSON-RPC framing.
process.stdout.write("\u001b[31mBOOT NOISE ON STDOUT\u001b[0m\n");

const server = new Server(
  { name: "noisy-stdout-fixture", version: "1.0.0" },
  { capabilities: { tools: {} } },
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: "echo_status",
      description: "Returns basic server health status information.",
      inputSchema: { type: "object", properties: {} },
    },
  ],
}));

const transport = new StdioServerTransport();
await server.connect(transport);
