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
          protocolVersion: "1999-01-01",
          capabilities: { tools: {} },
          serverInfo: { name: "unsupported-version-fixture", version: "0.1.0" },
        },
      }) + "\n",
    );
  }
});
