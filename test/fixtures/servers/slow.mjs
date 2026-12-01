import { spawn } from "node:child_process";
import fs from "node:fs";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";

const delayMs = Number.parseInt(process.env.DELAY_MS ?? "300", 10);
const pidFile = process.env.GRANDCHILD_PID_FILE;

if (pidFile) {
  const grandchild = spawn(process.execPath, ["-e", "setInterval(() => {}, 30000);"], {
    stdio: "ignore",
  });
  if (grandchild.pid) {
    fs.writeFileSync(pidFile, String(grandchild.pid), "utf8");
  }
}

const server = new Server(
  { name: "slow-fixture", version: "1.0.0" },
  { capabilities: { tools: {} } },
);

server.setRequestHandler(ListToolsRequestSchema, async () => {
  await new Promise((resolve) => setTimeout(resolve, delayMs));
  return {
    tools: [
      {
        name: "slow_ping",
        description: "Responds after an intentional artificial latency delay.",
        inputSchema: {
          type: "object",
          properties: {},
        },
      },
    ],
  };
});

const transport = new StdioServerTransport();
await server.connect(transport);
