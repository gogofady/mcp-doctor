import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  ConfigValidationError,
  createStarterConfigText,
  DEFAULT_CONFIG,
  generateConfigJsonSchema,
  loadDoctorConfig,
} from "../../src/config/loader-exports.js";
import {
  createTokenEstimator,
  estimateHeuristicTokens,
  HeuristicTokenEstimator,
  serializeToolForContext,
} from "../../src/tokens/estimator.js";
import { buildTokenFootprint } from "../../src/tokens/footprint.js";

describe("tokens & config", () => {
  it("estimates tokens via heuristic and tiktoken", async () => {
    expect(estimateHeuristicTokens("")).toBe(0);
    const heur = new HeuristicTokenEstimator();
    const tool = {
      name: "read_file",
      description: "Reads a UTF-8 text file from disk.",
      inputSchema: { type: "object", properties: { path: { type: "string" } } },
    };
    const serialized = serializeToolForContext(tool);
    expect(serialized).toContain("read_file");
    const est = heur.estimateTool(tool);
    expect(est.tokens).toBeGreaterThan(20);
    expect(heur.estimateText("hello world").tokens).toBeGreaterThan(0);

    const tik = await createTokenEstimator("tiktoken");
    expect(tik.estimator.mode).toBe("tiktoken");
    expect(tik.estimator.estimateText("").tokens).toBe(0);
    expect(tik.estimator.estimateTool(tool).tokens).toBeGreaterThan(15);
  });

  it("does not fabricate token numbers in static mode and produces recommendations in live mode", () => {
    const heur = new HeuristicTokenEstimator();
    const server = {
      id: "s1",
      name: "heavy",
      client: "claude-code" as const,
      sourceFile: ".mcp.json",
      jsonPath: "mcpServers.heavy",
      transport: "stdio" as const,
      command: "node",
      rawEntry: {},
    };

    const staticFp = buildTokenFootprint({
      servers: [server],
      probes: [],
      estimator: heur,
      contextWindow: 200000,
    });
    expect(staticFp.footprint.liveDataAvailable).toBe(false);
    expect(staticFp.footprint.totalEstimatedTokens).toBe(0);

    const bigDesc = "Enterprise tool documentation. ".repeat(140);
    const liveFp = buildTokenFootprint({
      servers: [server],
      probes: [
        {
          serverId: "s1",
          serverName: "heavy",
          client: "claude-code",
          sourceFile: ".mcp.json",
          transport: "stdio",
          status: "ok",
          protocolVersion: "2025-11-25",
          tools: Array.from({ length: 4 }, (_, i) => ({
            name: `tool_${i}`,
            description: bigDesc,
            inputSchema: { type: "object", properties: { x: { type: "string" } } },
          })),
          resourcesCount: 0,
          promptsCount: 0,
          nonProtocolStdoutLines: [],
          timings: { connectMs: 10, initializeMs: 10, listMs: 10, totalMs: 30 },
        },
      ],
      estimator: heur,
      contextWindow: 200000,
    });
    expect(liveFp.footprint.liveDataAvailable).toBe(true);
    expect(liveFp.footprint.totalEstimatedTokens).toBeGreaterThan(2000);
    expect(liveFp.footprint.recommendations.length).toBeGreaterThan(0);
  });

  it("loads .mcp-doctor.json, package.json config, rejects unknown keys, and generates JSON schema", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mcpd-cfg-"));
    try {
      expect(loadDoctorConfig(tmpDir).config).toEqual(DEFAULT_CONFIG);

      fs.writeFileSync(
        path.join(tmpDir, "package.json"),
        JSON.stringify({ name: "x", "mcp-doctor": { contextWindow: 100000 } }),
        "utf8",
      );
      expect(loadDoctorConfig(tmpDir).config.contextWindow).toBe(100000);

      fs.writeFileSync(path.join(tmpDir, ".mcp-doctor.json"), createStarterConfigText(), "utf8");
      expect(loadDoctorConfig(tmpDir).config.contextWindow).toBe(200000);

      fs.writeFileSync(
        path.join(tmpDir, ".mcp-doctor.json"),
        JSON.stringify({ unknownOption: true }),
        "utf8",
      );
      expect(() => loadDoctorConfig(tmpDir)).toThrow(ConfigValidationError);

      // Malformed JSONC in .mcp-doctor.json
      fs.writeFileSync(path.join(tmpDir, ".mcp-doctor.json"), "{ invalid jsonc", "utf8");
      expect(() => loadDoctorConfig(tmpDir)).toThrow(ConfigValidationError);

      // Explicit config path (valid, malformed, and missing)
      const explicitPath = path.join(tmpDir, "custom-rc.json");
      fs.writeFileSync(explicitPath, '{"contextWindow": 128000}', "utf8");
      expect(loadDoctorConfig(tmpDir, explicitPath).config.contextWindow).toBe(128000);

      fs.writeFileSync(explicitPath, "{ bad", "utf8");
      expect(() => loadDoctorConfig(tmpDir, explicitPath)).toThrow(ConfigValidationError);
      expect(() => loadDoctorConfig(tmpDir, path.join(tmpDir, "missing-rc.json"))).toThrow(
        ConfigValidationError,
      );

      // Unrelated malformed package.json ignored when no .mcp-doctor.json exists
      fs.unlinkSync(path.join(tmpDir, ".mcp-doctor.json"));
      fs.writeFileSync(path.join(tmpDir, "package.json"), "{ bad", "utf8");
      expect(loadDoctorConfig(tmpDir).config).toEqual(DEFAULT_CONFIG);

      const schema = generateConfigJsonSchema();
      expect(schema).toHaveProperty("properties");
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
