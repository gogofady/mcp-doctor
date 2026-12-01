import readline from "node:readline";

const loopCursor = process.env.LOOP_CURSOR === "1";
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });

rl.on("line", (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.method === "initialize") {
    process.stdout.write(
      JSON.stringify({
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          protocolVersion: "2025-11-25",
          capabilities: { tools: {} },
          serverInfo: { name: "paginated-fixture", version: "1.0.0" },
        },
      }) + "\n",
    );
  } else if (msg.method === "tools/list") {
    const cursor = msg.params?.cursor;
    if (loopCursor) {
      process.stdout.write(
        JSON.stringify({
          jsonrpc: "2.0",
          id: msg.id,
          result: {
            tools: [
              {
                name: "loop_tool",
                description: "Repeats cursor forever to test infinite loop protection.",
                inputSchema: { type: "object", properties: {} },
              },
            ],
            nextCursor: "stuck-cursor",
          },
        }) + "\n",
      );
      return;
    }

    if (!cursor) {
      process.stdout.write(
        JSON.stringify({
          jsonrpc: "2.0",
          id: msg.id,
          result: {
            tools: [
              {
                name: "page_one_tool",
                description: "First paginated tool returned on page one.",
                inputSchema: { type: "object", properties: {} },
              },
            ],
            nextCursor: "page-2",
          },
        }) + "\n",
      );
    } else if (cursor === "page-2") {
      process.stdout.write(
        JSON.stringify({
          jsonrpc: "2.0",
          id: msg.id,
          result: {
            tools: [
              {
                name: "page_two_tool",
                description: "Second paginated tool returned on page two.",
                inputSchema: { type: "object", properties: {} },
              },
            ],
            nextCursor: "page-3",
          },
        }) + "\n",
      );
    } else {
      process.stdout.write(
        JSON.stringify({
          jsonrpc: "2.0",
          id: msg.id,
          result: {
            tools: [
              {
                name: "page_three_tool",
                description: "Third paginated tool returned on final page.",
                inputSchema: { type: "object", properties: {} },
              },
            ],
          },
        }) + "\n",
      );
    }
  }
});
