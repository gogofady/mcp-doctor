import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { describe, expect, it } from "vitest";
import { runAnalyzers } from "../../src/analyzers/runner.js";
import { DEFAULT_CONFIG } from "../../src/config/schema.js";
import { buildMinimalProbeEnv } from "../../src/probe/env.js";
import { isLocalhostUrl, probeServer } from "../../src/probe/prober.js";
import { HeuristicTokenEstimator } from "../../src/tokens/estimator.js";
import { buildTokenFootprint } from "../../src/tokens/footprint.js";
import type { DiscoveredServer, DiscoveryResult } from "../../src/types.js";

const FIXTURES_DIR = path.resolve(process.cwd(), "test/fixtures/servers");

function fixtureServer(name: string, file: string, env?: Record<string, string>): DiscoveredServer {
  return {
    id: `custom:fixture:${name}`,
    name,
    client: "custom",
    sourceFile: "fixture.json",
    jsonPath: `mcpServers.${name}`,
    transport: "stdio",
    command: process.execPath,
    args: [path.join(FIXTURES_DIR, file)],
    env,
    rawEntry: {},
  };
}

function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

describe("probe integration against real fixture MCP servers", () => {
  it("builds minimal env without leaking arbitrary parent env vars unless allowlisted", () => {
    const fakeParent = {
      PATH: process.env.PATH ?? "",
      SECRET_PARENT_TOKEN: "should-not-leak",
      ALLOWED_VAR: "allowed-value",
    } as unknown as NodeJS.ProcessEnv;

    const minimal = buildMinimalProbeEnv({
      serverEnv: {
        EXP_ALLOWED: "${ALLOWED_VAR}",
        EXP_BLOCKED: "${SECRET_PARENT_TOKEN}",
      },
      envAllowlist: ["ALLOWED_VAR"],
      inheritEnv: false,
      parentEnv: fakeParent,
    });

    expect(minimal.inheritedFullEnv).toBe(false);
    expect(minimal.env.SECRET_PARENT_TOKEN).toBeUndefined();
    expect(minimal.env.EXP_ALLOWED).toBe("allowed-value");
    expect(minimal.env.EXP_BLOCKED).toBe("${SECRET_PARENT_TOKEN}");

    const full = buildMinimalProbeEnv({ inheritEnv: true, parentEnv: fakeParent });
    expect(full.inheritedFullEnv).toBe(true);
    expect(full.env.SECRET_PARENT_TOKEN).toBe("should-not-leak");
  });

  it("probes healthy stdio fixture and records protocolVersion, tools, resources, prompts", async () => {
    const srv = fixtureServer("healthy", "healthy.mjs");
    const res = await probeServer(srv, { timeoutMs: 8000 });
    expect(res.status).toBe("ok");
    expect(res.protocolVersion).toBeTruthy();
    expect(res.serverInfo?.name).toBe("healthy-fixture");
    expect(res.tools.map((t) => t.name)).toEqual(["add_numbers", "format_greeting"]);
    expect(res.resourcesCount).toBe(1);
    expect(res.promptsCount).toBe(1);
    expect(res.nonProtocolStdoutLines).toHaveLength(0);
  });

  it("handles slow timeout and kills the entire process tree (zero orphan grandchild)", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mcpd-tree-"));
    const pidFile = path.join(tmpDir, "grandchild.pid");
    try {
      const srv = fixtureServer("slow", "slow.mjs", {
        DELAY_MS: "8000",
        GRANDCHILD_PID_FILE: pidFile,
      });
      const res = await probeServer(srv, { timeoutMs: 450 });
      expect(res.status).toBe("failed");
      expect(res.failureCategory).toBe("handshake_timeout");

      // Give OS a brief tick to finalize taskkill / SIGKILL tree termination
      await new Promise((r) => setTimeout(r, 250));
      if (fs.existsSync(pidFile)) {
        const grandchildPid = Number.parseInt(fs.readFileSync(pidFile, "utf8").trim(), 10);
        expect(isPidAlive(grandchildPid)).toBe(false);
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("captures and redacts stderr on crashing fixture", async () => {
    const srv = fixtureServer("crashing", "crashing.mjs");
    const res = await probeServer(srv, { timeoutMs: 5000 });
    expect(res.status).toBe("failed");
    expect(res.failureCategory).toBe("exited_early");
    expect(res.stderrSnippet).toContain("***REDACTED***");
    expect(res.stderrSnippet).not.toContain("sk-ant-api03");
  });

  it("detects non-protocol stdout noise in noisy-stdout fixture", async () => {
    const srv = fixtureServer("noisy", "noisy-stdout.mjs");
    const res = await probeServer(srv, { timeoutMs: 8000 });
    expect(res.status).toBe("ok");
    expect(res.nonProtocolStdoutLines.length).toBeGreaterThan(0);
  });

  it("probes poisoned, invalid-schema, huge-toolset, paginated, and unsupported-version fixtures", async () => {
    const poisoned = await probeServer(fixtureServer("poisoned", "poisoned-description.mjs"), {
      timeoutMs: 8000,
    });
    expect(poisoned.status).toBe("ok");

    const invalidSchema = await probeServer(fixtureServer("invalid", "invalid-schema.mjs"), {
      timeoutMs: 8000,
    });
    expect(invalidSchema.status).toBe("ok");

    const huge = await probeServer(fixtureServer("huge", "huge-toolset.mjs"), {
      timeoutMs: 8000,
    });
    expect(huge.status).toBe("ok");
    expect(huge.tools).toHaveLength(30);

    const paginatedOk = await probeServer(fixtureServer("paged", "paginated.mjs"), {
      timeoutMs: 8000,
    });
    expect(paginatedOk.status).toBe("ok");
    expect(paginatedOk.tools.map((t) => t.name)).toEqual([
      "page_one_tool",
      "page_two_tool",
      "page_three_tool",
    ]);

    const paginatedLoop = await probeServer(
      fixtureServer("paged-loop", "paginated.mjs", { LOOP_CURSOR: "1" }),
      { timeoutMs: 8000 },
    );
    expect(paginatedLoop.paginationWarning).toContain("repeated");

    const badVer = await probeServer(fixtureServer("badver", "unsupported-version.mjs"), {
      timeoutMs: 8000,
    });
    expect(badVer.status).toBe("failed");
    expect(badVer.failureCategory).toBe("protocol_error");

    const discovery: DiscoveryResult = {
      scannedFiles: [],
      parseErrors: [],
      servers: [
        fixtureServer("poisoned", "poisoned-description.mjs"),
        fixtureServer("invalid", "invalid-schema.mjs"),
        fixtureServer("huge", "huge-toolset.mjs"),
        fixtureServer("paged-loop", "paginated.mjs"),
        fixtureServer("badver", "unsupported-version.mjs"),
      ],
    };
    const probes = [poisoned, invalidSchema, huge, paginatedLoop, badVer];
    const { footprint, toolsByServerId } = buildTokenFootprint({
      servers: discovery.servers,
      probes,
      estimator: new HeuristicTokenEstimator(),
      contextWindow: 200000,
    });
    const findings = runAnalyzers({
      discovery,
      probes,
      footprint,
      toolsByServerId,
      config: DEFAULT_CONFIG,
    });
    const ruleIds = new Set(findings.map((f) => f.ruleId));
    expect(ruleIds.has("MCPD-SEC-001")).toBe(true);
    expect(ruleIds.has("MCPD-SEC-002")).toBe(true);
    expect(ruleIds.has("MCPD-SEC-003")).toBe(true);
    expect(ruleIds.has("MCPD-SEC-012")).toBe(true);
    expect(ruleIds.has("MCPD-HLT-003")).toBe(true);
    expect(ruleIds.has("MCPD-HLT-004")).toBe(true);
    expect(ruleIds.has("MCPD-HLT-005")).toBe(true);
    expect(ruleIds.has("MCPD-HLT-006")).toBe(true);
    expect(ruleIds.has("MCPD-HLT-010")).toBe(true);
    expect(ruleIds.has("MCPD-CTX-001")).toBe(true);
    expect(ruleIds.has("MCPD-CTX-005")).toBe(true);
  });

  it("supports StreamableHTTP probing, 401 auth_required classification, and refuses non-localhost plain HTTP", async () => {
    expect(isLocalhostUrl("http://127.0.0.1:3000/mcp")).toBe(true);
    expect(isLocalhostUrl("https://example.com/mcp")).toBe(false);

    const insecureRemote = await probeServer({
      id: "r1",
      name: "remote-http",
      client: "custom",
      sourceFile: "x.json",
      jsonPath: "mcpServers.r1",
      transport: "http",
      url: "http://remote.example.com/mcp",
      rawEntry: {},
    });
    expect(insecureRemote.status).toBe("failed");
    expect(insecureRemote.failureCategory).toBe("insecure_url");

    // 401 auth-required local HTTP server
    const authServer = http.createServer((_req, res) => {
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Unauthorized" }));
    });
    await new Promise<void>((resolve) => authServer.listen(0, "127.0.0.1", resolve));
    const authPort = (authServer.address() as { port: number }).port;

    // Healthy StreamableHTTP server
    const mcpHttpServer = http.createServer(async (req, res) => {
      const mcp = new Server(
        { name: "http-healthy", version: "1.0.0" },
        { capabilities: { tools: {} } },
      );
      mcp.setRequestHandler(ListToolsRequestSchema, async () => ({
        tools: [
          {
            name: "http_ping",
            description: "Remote StreamableHTTP ping tool.",
            inputSchema: { type: "object", properties: {} },
          },
        ],
      }));
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
      await mcp.connect(transport);
      await transport.handleRequest(req, res);
    });
    await new Promise<void>((resolve) => mcpHttpServer.listen(0, "127.0.0.1", resolve));
    const mcpPort = (mcpHttpServer.address() as { port: number }).port;

    try {
      const authRes = await probeServer(
        {
          id: "auth",
          name: "auth-srv",
          client: "custom",
          sourceFile: "x.json",
          jsonPath: "mcpServers.auth",
          transport: "http",
          url: `http://127.0.0.1:${authPort}/mcp`,
          rawEntry: {},
        },
        { timeoutMs: 5000 },
      );
      expect(authRes.status).toBe("auth_required");
      expect(authRes.failureCategory).toBe("auth_required");

      const okHttpRes = await probeServer(
        {
          id: "http-ok",
          name: "http-ok",
          client: "custom",
          sourceFile: "x.json",
          jsonPath: "mcpServers.http-ok",
          transport: "http",
          url: `http://127.0.0.1:${mcpPort}/mcp`,
          rawEntry: {},
        },
        { timeoutMs: 5000 },
      );
      expect(okHttpRes.status).toBe("ok");
      expect(okHttpRes.tools.map((t) => t.name)).toEqual(["http_ping"]);
    } finally {
      authServer.close();
      mcpHttpServer.close();
    }
  });

  it("classifies disabled, missing command/url, invalid URL, command_not_found, and connection_refused cleanly", async () => {
    const skipped = await probeServer({
      id: "skip",
      name: "skip",
      client: "custom",
      sourceFile: "x.json",
      jsonPath: "mcpServers.skip",
      transport: "stdio",
      command: "node",
      disabled: true,
      rawEntry: {},
    });
    expect(skipped.status).toBe("skipped");

    const noCmd = await probeServer({
      id: "nocmd",
      name: "nocmd",
      client: "custom",
      sourceFile: "x.json",
      jsonPath: "mcpServers.nocmd",
      transport: "stdio",
      rawEntry: {},
    });
    expect(noCmd.failureCategory).toBe("command_not_found");

    const enoent = await probeServer({
      id: "enoent",
      name: "enoent",
      client: "custom",
      sourceFile: "x.json",
      jsonPath: "mcpServers.enoent",
      transport: "stdio",
      command: "definitely_nonexistent_mcp_binary_xyz_999",
      rawEntry: {},
    });
    expect(enoent.status).toBe("failed");
    expect(["command_not_found", "exited_early"]).toContain(enoent.failureCategory);

    const noUrl = await probeServer({
      id: "nourl",
      name: "nourl",
      client: "custom",
      sourceFile: "x.json",
      jsonPath: "mcpServers.nourl",
      transport: "http",
      rawEntry: {},
    });
    expect(noUrl.failureCategory).toBe("invalid_response");

    const badUrl = await probeServer({
      id: "badurl",
      name: "badurl",
      client: "custom",
      sourceFile: "x.json",
      jsonPath: "mcpServers.badurl",
      transport: "sse",
      url: "not a url",
      rawEntry: {},
    });
    expect(badUrl.failureCategory).toBe("invalid_response");

    const refused = await probeServer(
      {
        id: "refused",
        name: "refused",
        client: "custom",
        sourceFile: "x.json",
        jsonPath: "mcpServers.refused",
        transport: "sse",
        url: "http://127.0.0.1:1/sse",
        headers: { "X-Test": "1" },
        rawEntry: {},
      },
      { timeoutMs: 2000 },
    );
    expect(refused.status).toBe("failed");
  });
});
