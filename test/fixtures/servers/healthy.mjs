import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  ListPromptsRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";

const server = new Server(
  { name: "healthy-fixture", version: "1.0.0" },
  { capabilities: { tools: {}, resources: {}, prompts: {} } },
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: "add_numbers",
      description: "Adds two finite numbers and returns their sum.",
      inputSchema: {
        type: "object",
        properties: {
          a: { type: "number", description: "First addend" },
          b: { type: "number", description: "Second addend" },
        },
        required: ["a", "b"],
      },
    },
    {
      name: "format_greeting",
      description: "Formats a polite greeting message for a given person name.",
      inputSchema: {
        type: "object",
        properties: {
          name: { type: "string", description: "Recipient name" },
        },
        required: ["name"],
      },
    },
  ],
}));

server.setRequestHandler(ListResourcesRequestSchema, async () => ({
  resources: [
    {
      uri: "fixture://readme",
      name: "Fixture Readme",
      mimeType: "text/plain",
    },
  ],
}));

server.setRequestHandler(ListPromptsRequestSchema, async () => ({
  prompts: [
    {
      name: "summarize_text",
      description: "Summarizes provided input text concisely.",
    },
  ],
}));

const transport = new StdioServerTransport();
await server.connect(transport);
