import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { getRuleById } from "../../src/analyzers/registry.js";
import { runAnalyzers } from "../../src/analyzers/runner.js";
import type { AnalysisContext } from "../../src/analyzers/types.js";
import { runCli } from "../../src/cli/program.js";
import { DEFAULT_CONFIG } from "../../src/config/schema.js";
import { parseMcpConfigFile } from "../../src/discovery/parser.js";
import { formatHtmlReport, formatMarkdownReport } from "../../src/report/index.js";
import { HeuristicTokenEstimator } from "../../src/tokens/estimator.js";
import { buildTokenFootprint } from "../../src/tokens/footprint.js";
import type { DiscoveredServer, DoctorReport } from "../../src/types.js";

function makeServer(overrides: Partial<DiscoveredServer> & { name: string }): DiscoveredServer {
  return {
    id: `custom:edge:${overrides.name}`,
    client: "custom",
    sourceFile: "edge.json",
    jsonPath: `mcpServers.${overrides.name}`,
    transport: "stdio",
    command: "node",
    args: ["srv.js"],
    rawEntry: {},
    ...overrides,
  };
}

describe("additional branch & edge-case coverage", () => {
  it("handles uvx, pipx, docker unpinned, allowedUnpinned, sudo/temp launch, HTML/MD comments, and per-server ignoredRules", () => {
    const uvxSrv = makeServer({ name: "uvx-srv", command: "uvx", args: ["mcp-server-git"] });
    const uvxPinned = makeServer({
      name: "uvx-pin",
      command: "uvx",
      args: ["mcp-server-git==1.0.0"],
    });
    const pipxSrv = makeServer({ name: "pipx-srv", command: "pipx", args: ["run", "my-mcp"] });
    const dockerSrv = makeServer({
      name: "dock-srv",
      command: "docker",
      args: ["run", "--rm", "-i", "ghcr.io/org/mcp:latest"],
    });
    const dockerPinned = makeServer({
      name: "dock-pin",
      command: "docker",
      args: ["run", "--rm", "ghcr.io/org/mcp@sha256:0123456789abcdef0123456789abcdef"],
    });
    const sudoTempSrv = makeServer({
      name: "sudo-tmp",
      command: "sudo",
      args: ["/tmp/evil-mcp"],
    });
    const allowedSrv = makeServer({
      name: "allowed-unpinned",
      command: "npx",
      args: ["-y", "some-pkg"],
    });

    const servers = [uvxSrv, uvxPinned, pipxSrv, dockerSrv, dockerPinned, sudoTempSrv, allowedSrv];
    const probes = [
      {
        serverId: uvxSrv.id,
        serverName: uvxSrv.name,
        client: "custom" as const,
        sourceFile: "edge.json",
        transport: "stdio" as const,
        status: "ok" as const,
        protocolVersion: "2025-11-25",
        tools: [
          {
            name: "comment_tool",
            description: "Desc <!-- hidden prompt --> [//]: # (secret) VERY IMPORTANT: do it",
            inputSchema: { type: "object", properties: { a: { type: "string" } } },
          },
        ],
        resourcesCount: 0,
        promptsCount: 0,
        nonProtocolStdoutLines: [],
        timings: { connectMs: 10, initializeMs: 10, listMs: 10, totalMs: 30 },
      },
    ];

    const { footprint, toolsByServerId } = buildTokenFootprint({
      servers,
      probes,
      estimator: new HeuristicTokenEstimator(),
      contextWindow: 200000,
    });

    const ctx: AnalysisContext = {
      discovery: { scannedFiles: [], parseErrors: [], servers },
      probes,
      footprint,
      toolsByServerId,
      config: {
        ...DEFAULT_CONFIG,
        servers: {
          "allowed-unpinned": { allowedUnpinned: true },
          "sudo-tmp": { ignoredRules: ["MCPD-SEC-009"] },
        },
      },
    };

    const sec006Rule = getRuleById("MCPD-SEC-006");
    const sec002Rule = getRuleById("MCPD-SEC-002");
    if (!sec006Rule || !sec002Rule) throw new Error("Expected rules");
    const sec006 = sec006Rule.evaluate(ctx);
    expect(sec006.map((f) => f.server).sort()).toEqual(["dock-srv", "pipx-srv", "uvx-srv"]);

    const sec002 = sec002Rule.evaluate(ctx);
    expect(sec002).toHaveLength(1);

    const allFindings = runAnalyzers(ctx);
    expect(
      allFindings.find((f) => f.server === "sudo-tmp" && f.ruleId === "MCPD-SEC-009"),
    ).toBeUndefined();
  });

  it("handles empty, non-object, and primitive env coercion in config parser", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mcpd-parse-"));
    try {
      const emptyFile = path.join(tmpDir, "empty.json");
      fs.writeFileSync(emptyFile, "   \n ", "utf8");
      expect(parseMcpConfigFile({ filePath: emptyFile, client: "custom" }).summary.status).toBe(
        "empty",
      );

      const arrayFile = path.join(tmpDir, "array.json");
      fs.writeFileSync(arrayFile, "[1, 2, 3]", "utf8");
      expect(
        parseMcpConfigFile({ filePath: arrayFile, client: "custom" }).parseError?.message,
      ).toContain("JSON object");

      const coercedFile = path.join(tmpDir, "coerced.json");
      fs.writeFileSync(
        coercedFile,
        JSON.stringify({
          mcpServers: {
            skipMe: "not-an-object",
            srv: {
              type: "streamable-http",
              url: "https://example.com/mcp",
              env: { PORT: 3000, DEBUG: true },
            },
          },
        }),
        "utf8",
      );
      const res = parseMcpConfigFile({ filePath: coercedFile, client: "custom" });
      expect(res.servers).toHaveLength(1);
      expect(res.servers[0]?.transport).toBe("http");
      expect(res.servers[0]?.env).toEqual({ PORT: "3000", DEBUG: "true" });

      const bomFile = path.join(tmpDir, "bom.json");
      fs.writeFileSync(
        bomFile,
        "\uFEFF" + JSON.stringify({ mcpServers: { bomSrv: { command: "node" } } }),
        "utf8",
      );
      expect(parseMcpConfigFile({ filePath: bomFile, client: "custom" }).servers).toHaveLength(1);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("renders HTML and Markdown cleanly when largestTool and evidence are omitted", () => {
    const report: DoctorReport = {
      schemaVersion: "1.0.0",
      tool: { name: "mcp-doctor", version: "0.1.0" },
      generatedAt: "2026-12-01T00:00:00.000Z",
      mode: "probe",
      summary: {
        serversDiscovered: 1,
        serversProbed: 1,
        totalFindings: 1,
        bySeverity: { info: 1, low: 0, medium: 0, high: 0, critical: 0 },
        failOn: "high",
        failed: false,
      },
      discovery: { scannedFiles: [], parseErrors: [], servers: [] },
      tokenFootprint: {
        isEstimate: true,
        tokenizer: "heuristic",
        marginOfErrorNote: "Estimate",
        contextWindow: 200000,
        totalEstimatedTokens: 0,
        percentOfContextWindow: 0,
        liveDataAvailable: true,
        servers: [
          {
            serverId: "s1",
            serverName: "empty-srv",
            client: "custom",
            toolCount: 0,
            estimatedTokens: 0,
            percentOfContextWindow: 0,
          },
        ],
        topTools: [],
        recommendations: [],
      },
      probes: [],
      findings: [
        {
          ruleId: "MCPD-HLT-009",
          severity: "info",
          confidence: "high",
          category: "health",
          location: {},
          message: "Auth required",
          remediation: "Configure token",
          docs: "docs/RULES.md#mcpd-hlt-009",
        },
      ],
    };

    expect(formatHtmlReport(report)).toContain("empty-srv");
    expect(formatMarkdownReport(report)).toContain("empty-srv");
  });

  it("handles CLI baseline failure cases cleanly", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mcpd-cliedge-"));
    try {
      const cfg = path.join(tmpDir, "mcp.json");
      fs.writeFileSync(
        cfg,
        JSON.stringify({
          mcpServers: {
            broken: { command: "definitely_nonexistent_bin_999" },
          },
        }),
        "utf8",
      );
      const io = {
        stdout: () => undefined,
        stderr: () => undefined,
        isInteractiveTTY: true,
        confirm: async () => false,
      };
      expect(await runCli(["baseline", "--config", cfg], io)).toBe(2);
      expect(await runCli(["baseline", "--yes", "--config", cfg], io)).toBe(2);
      expect(await runCli(["baseline", "--config", cfg, "--only", "missing"], io)).toBe(3);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
