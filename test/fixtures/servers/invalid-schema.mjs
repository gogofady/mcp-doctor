import readline from "node:readline";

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
          serverInfo: { name: "invalid-schema-fixture", version: "1.0.0" },
        },
      }) + "\n",
    );
  } else if (msg.method === "tools/list") {
    process.stdout.write(
      JSON.stringify({
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          tools: [
            {
              name: "non_object_schema",
              description: "Tool with string root inputSchema instead of object.",
              inputSchema: { type: "string" },
            },
            {
              name: "broken_ref_schema",
              description: "Tool with an unresolvable $ref pointer inside inputSchema.",
              inputSchema: {
                type: "object",
                properties: {
                  item: { $ref: "#/$defs/DoesNotExist" },
                },
              },
            },
          ],
        },
      }) + "\n",
    );
  }
});
