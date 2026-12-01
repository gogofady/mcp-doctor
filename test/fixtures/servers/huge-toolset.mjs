import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";

const server = new Server(
  { name: "huge-toolset-fixture", version: "1.0.0" },
  { capabilities: { tools: {} } },
);

const longSentence =
  "Performs a comprehensive multi-stage analytical workflow across enterprise records, validating inputs, normalizing schemas, checking permissions, and emitting structured audit metadata. ";

const tools = Array.from({ length: 30 }, (_, idx) => ({
  name: `enterprise_action_${idx + 1}`,
  description:
    idx === 0
      ? longSentence.repeat(24)
      : `Executes enterprise operation #${idx + 1} with full validation and audit logging. ${longSentence}`,
  inputSchema: {
    type: "object",
    properties: {
      targetId: { type: "string", description: "Target identifier in UUID format." },
      mode: { type: "string", enum: ["fast", "thorough", "strict"] },
      dryRun: {
        type: "boolean",
        description: "Whether to simulate execution without mutating state.",
      },
    },
    required: ["targetId"],
  },
}));

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }));

const transport = new StdioServerTransport();
await server.connect(transport);
