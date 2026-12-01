import { SUPPORTED_PROTOCOL_VERSIONS } from "@modelcontextprotocol/sdk/types.js";
import { Ajv } from "ajv";
import addFormats from "ajv-formats";
import type { Finding } from "../types.js";
import { redactText } from "../util/redact.js";
import { sanitizeTerminalText } from "../util/sanitize.js";
import { makeDocsUrl, type AnalysisContext, type RegisteredRule } from "./types.js";

const VALID_TOOL_NAME_RE = /^[a-zA-Z0-9_-]{1,64}$/;

const ajvInstance = new Ajv({
  allErrors: true,
  strict: false,
  validateSchema: true,
});
(addFormats as unknown as (ajv: Ajv) => void)(ajvInstance);

function validateJsonSchemaObject(schema: Record<string, unknown> | undefined): {
  valid: boolean;
  reason?: string;
} {
  if (!schema || typeof schema !== "object" || Array.isArray(schema)) {
    return { valid: false, reason: "inputSchema is missing or not an object" };
  }
  if (schema.type !== "object") {
    return {
      valid: false,
      reason: `inputSchema.type must be "object" (got ${JSON.stringify(schema.type)})`,
    };
  }
  try {
    ajvInstance.compile(schema);
  } catch (err) {
    return {
      valid: false,
      reason: err instanceof Error ? err.message : String(err),
    };
  }
  return { valid: true };
}

export const HEALTH_RULES: RegisteredRule[] = [
  {
    meta: {
      id: "MCPD-CFG-001",
      title: "Malformed MCP configuration file",
      category: "config",
      defaultSeverity: "medium",
      defaultConfidence: "high",
      description: "An MCP configuration file could not be parsed as valid JSON/JSONC.",
      rationale:
        "Malformed config files cause MCP clients to silently ignore servers or fail on startup.",
      remediation: "Fix the JSON syntax error at the reported file, line, and column.",
      exampleBad: '{ "mcpServers": { "bad": { "command": "node", } } (in strict JSON client)',
      exampleGood: '{ "mcpServers": { "good": { "command": "node" } } }',
      limitations:
        "Follows each client's comment/trailing-comma tolerance; custom strictness differences in future client versions may vary.",
      docsUrl: makeDocsUrl("MCPD-CFG-001"),
    },
    evaluate(ctx: AnalysisContext): Finding[] {
      return ctx.discovery.parseErrors.map((err) => ({
        ruleId: "MCPD-CFG-001",
        severity: "medium",
        confidence: "high",
        category: "config",
        client: err.client,
        location: { file: err.path, line: err.line, column: err.column },
        message: `Malformed config file '${err.path}' (${err.client}) at ${err.line}:${err.column}: ${err.message}`,
        evidence: `${err.path}:${err.line}:${err.column}`,
        remediation: "Correct the JSON syntax error so the client can load the configured servers.",
        docs: makeDocsUrl("MCPD-CFG-001"),
      }));
    },
  },
  {
    meta: {
      id: "MCPD-CFG-002",
      title: "Duplicate server name across configurations",
      category: "config",
      defaultSeverity: "low",
      defaultConfidence: "high",
      description:
        "The same MCP server name is defined in multiple discovered configuration files or scopes.",
      rationale:
        "Duplicate server names across user and project scopes can shadow settings or cause confusing overrides depending on client precedence.",
      remediation:
        "Use distinct names or remove redundant server definitions from one of the configuration scopes.",
      exampleBad: "'github' defined in both ~/.claude.json and ./.mcp.json.",
      exampleGood: "Each server name appears once per effective client setup.",
      limitations:
        "Cross-client sharing (same server configured in both Claude Desktop and Cursor) is normal and flagged only as low severity.",
      docsUrl: makeDocsUrl("MCPD-CFG-002"),
    },
    evaluate(ctx: AnalysisContext): Finding[] {
      const byName = new Map<string, { file: string; client: string }[]>();
      for (const srv of ctx.discovery.servers) {
        const list = byName.get(srv.name) ?? [];
        list.push({ file: srv.sourceFile, client: srv.client });
        byName.set(srv.name, list);
      }
      const findings: Finding[] = [];
      for (const [name, entries] of byName.entries()) {
        if (entries.length > 1) {
          findings.push({
            ruleId: "MCPD-CFG-002",
            severity: "low",
            confidence: "high",
            category: "config",
            server: name,
            location: { file: entries[0]?.file },
            message: `Server name '${name}' is configured ${entries.length} times across: ${entries.map((e) => `${e.client} (${e.file})`).join("; ")}.`,
            evidence: `${entries.length} definitions for '${sanitizeTerminalText(name, 50)}'`,
            remediation:
              "Ensure duplicate definitions are intentional and consistent across scopes/clients.",
            docs: makeDocsUrl("MCPD-CFG-002"),
          });
        }
      }
      return findings;
    },
  },
  {
    meta: {
      id: "MCPD-HLT-001",
      title: "MCP server failed to start or connect",
      category: "health",
      defaultSeverity: "high",
      defaultConfidence: "high",
      description: "Probing the configured MCP server failed before completing discovery.",
      rationale:
        "Broken servers silently fail inside clients, leaving users wondering why expected tools are missing.",
      remediation:
        "Verify the executable path, runtime dependencies, required environment variables, or remote URL reachability.",
      exampleBad: '"command": "nonexistent-mcp-bin" -> command_not_found (ENOENT)',
      exampleGood: "Server starts cleanly and completes MCP initialization.",
      limitations:
        "Stdio probes run with a minimal environment by default; servers needing host env vars may require --env-allowlist.",
      docsUrl: makeDocsUrl("MCPD-HLT-001"),
    },
    evaluate(ctx: AnalysisContext): Finding[] {
      const findings: Finding[] = [];
      for (const probe of ctx.probes) {
        if (
          probe.status === "failed" &&
          probe.failureCategory !== "handshake_timeout" &&
          probe.failureCategory !== "protocol_error"
        ) {
          findings.push({
            ruleId: "MCPD-HLT-001",
            severity: "high",
            confidence: "high",
            category: "health",
            server: probe.serverName,
            client: probe.client,
            location: { file: probe.sourceFile },
            message: `Server '${probe.serverName}' failed (${probe.failureCategory ?? "unknown_error"}): ${sanitizeTerminalText(probe.errorMessage ?? "unknown error", 160)}`,
            evidence: sanitizeTerminalText(
              redactText(probe.stderrSnippet ?? probe.errorMessage ?? ""),
              180,
            ),
            remediation:
              "Check command path, required env vars (--env-allowlist), or server stderr output.",
            docs: makeDocsUrl("MCPD-HLT-001"),
          });
        }
      }
      return findings;
    },
  },
  {
    meta: {
      id: "MCPD-HLT-002",
      title: "MCP handshake timeout or initialization error",
      category: "health",
      defaultSeverity: "high",
      defaultConfidence: "high",
      description:
        "The server did not complete the MCP `initialize` handshake within the timeout or returned an initialization error.",
      rationale:
        "Hanging or slow startup blocks client initialization and drops the server from active sessions.",
      remediation:
        "Ensure the server responds promptly to `initialize` on stdio/HTTP and test with a larger `--timeout` if cold-starting.",
      exampleBad:
        "Server hangs for >10s during cold package download or never answers `initialize`.",
      exampleGood: "Server responds to `initialize` within <3,000ms.",
      limitations:
        "First-run `npx` cold downloads may exceed the default 10,000ms timeout on slow networks.",
      docsUrl: makeDocsUrl("MCPD-HLT-002"),
    },
    evaluate(ctx: AnalysisContext): Finding[] {
      const findings: Finding[] = [];
      for (const probe of ctx.probes) {
        if (probe.status === "failed" && probe.failureCategory === "handshake_timeout") {
          findings.push({
            ruleId: "MCPD-HLT-002",
            severity: "high",
            confidence: "high",
            category: "health",
            server: probe.serverName,
            client: probe.client,
            location: { file: probe.sourceFile },
            message: `Server '${probe.serverName}' timed out during MCP handshake (${probe.timings.totalMs}ms).`,
            evidence: sanitizeTerminalText(
              redactText(probe.errorMessage ?? "handshake timeout"),
              140,
            ),
            remediation:
              "Pre-install dependencies instead of cold-downloading at launch, or inspect server startup blocking.",
            docs: makeDocsUrl("MCPD-HLT-002"),
          });
        }
      }
      return findings;
    },
  },
  {
    meta: {
      id: "MCPD-HLT-003",
      title: "Unsupported or mismatched MCP protocol version",
      category: "health",
      defaultSeverity: "high",
      defaultConfidence: "high",
      description:
        "The server negotiated an MCP protocol version not supported by the official MCP SDK.",
      rationale:
        "Incompatible protocol revisions cause capability mismatches or rejected connections in modern MCP clients.",
      remediation:
        "Upgrade the MCP server SDK to emit a supported protocol version (e.g. 2025-11-25 or 2025-03-26).",
      exampleBad: 'protocolVersion: "1999-01-01"',
      exampleGood: 'protocolVersion: "2025-11-25"',
      limitations:
        "Checks against SUPPORTED_PROTOCOL_VERSIONS exported by the installed @modelcontextprotocol/sdk.",
      docsUrl: makeDocsUrl("MCPD-HLT-003"),
    },
    evaluate(ctx: AnalysisContext): Finding[] {
      const findings: Finding[] = [];
      for (const probe of ctx.probes) {
        const unsupportedRuntime =
          probe.status === "failed" && probe.failureCategory === "protocol_error";
        const unsupportedRecorded =
          probe.protocolVersion !== undefined &&
          !SUPPORTED_PROTOCOL_VERSIONS.includes(probe.protocolVersion);

        if (unsupportedRuntime || unsupportedRecorded) {
          findings.push({
            ruleId: "MCPD-HLT-003",
            severity: "high",
            confidence: "high",
            category: "health",
            server: probe.serverName,
            client: probe.client,
            location: { file: probe.sourceFile },
            message: `Server '${probe.serverName}' protocol version issue: ${sanitizeTerminalText(probe.protocolVersion ?? probe.errorMessage ?? "unsupported protocol version", 120)}.`,
            evidence: `Supported: ${SUPPORTED_PROTOCOL_VERSIONS.join(", ")}`,
            remediation: "Update the server's MCP SDK to a supported protocol revision.",
            docs: makeDocsUrl("MCPD-HLT-003"),
          });
        }
      }
      return findings;
    },
  },
  {
    meta: {
      id: "MCPD-HLT-004",
      title: "tools/list failed or pagination did not terminate",
      category: "health",
      defaultSeverity: "high",
      defaultConfidence: "high",
      description:
        "`tools/list` failed, returned an invalid shape, or returned a non-terminating/looping pagination cursor.",
      rationale:
        "Infinite cursor loops hang MCP clients or exhaust memory when loading tool catalogs.",
      remediation:
        "Ensure `tools/list` returns valid `{ tools: [...] }` pages and omits `nextCursor` on the final page.",
      exampleBad: 'tools/list repeatedly returns nextCursor: "page-1"',
      exampleGood: "tools/list returns finite pages ending with undefined nextCursor.",
      limitations: "Enforces a hard cap of 50 pages per probe.",
      docsUrl: makeDocsUrl("MCPD-HLT-004"),
    },
    evaluate(ctx: AnalysisContext): Finding[] {
      const findings: Finding[] = [];
      for (const probe of ctx.probes) {
        if (probe.paginationWarning) {
          findings.push({
            ruleId: "MCPD-HLT-004",
            severity: "high",
            confidence: "high",
            category: "health",
            server: probe.serverName,
            client: probe.client,
            location: { file: probe.sourceFile },
            message: `Server '${probe.serverName}' pagination error: ${probe.paginationWarning}`,
            evidence: sanitizeTerminalText(probe.paginationWarning, 140),
            remediation:
              "Fix server cursor advancement so pagination terminates cleanly without repeating cursors.",
            docs: makeDocsUrl("MCPD-HLT-004"),
          });
        }
      }
      return findings;
    },
  },
  {
    meta: {
      id: "MCPD-HLT-005",
      title: "Invalid tool inputSchema JSON Schema",
      category: "health",
      defaultSeverity: "medium",
      defaultConfidence: "high",
      description:
        'A tool\'s `inputSchema` is missing `type: "object"`, fails JSON Schema compilation (Ajv), or contains unresolvable `$ref` pointers.',
      rationale:
        "Major LLM providers reject tools with invalid JSON Schemas at request time, breaking the entire conversation turn.",
      remediation:
        'Ensure every tool\'s `inputSchema` is a valid JSON Schema object with `type: "object"` and self-contained definitions.',
      exampleBad:
        '{ "type": "string" } or { "type": "object", "properties": { "a": { "$ref": "#/$defs/Missing" } } }',
      exampleGood:
        '{ "type": "object", "properties": { "query": { "type": "string" } }, "required": ["query"] }',
      limitations:
        "Validated via Ajv; provider-specific schema subset quirks (e.g. unsupported regex features) may still differ.",
      docsUrl: makeDocsUrl("MCPD-HLT-005"),
    },
    evaluate(ctx: AnalysisContext): Finding[] {
      const findings: Finding[] = [];
      for (const probe of ctx.probes) {
        if (probe.status !== "ok") continue;
        for (const tool of probe.tools) {
          const check = validateJsonSchemaObject(tool.inputSchema);
          if (!check.valid) {
            findings.push({
              ruleId: "MCPD-HLT-005",
              severity: "medium",
              confidence: "high",
              category: "health",
              server: probe.serverName,
              client: probe.client,
              location: { file: probe.sourceFile, tool: tool.name },
              message: `Tool '${tool.name}' on '${probe.serverName}' has invalid inputSchema: ${sanitizeTerminalText(check.reason ?? "invalid schema", 140)}`,
              evidence: sanitizeTerminalText(check.reason ?? "invalid JSON Schema", 140),
              remediation:
                'Fix the tool\'s JSON Schema so `type` is `"object"` and all `$ref` and schema keywords compile cleanly.',
              docs: makeDocsUrl("MCPD-HLT-005"),
            });
          }
        }
      }
      return findings;
    },
  },
  {
    meta: {
      id: "MCPD-HLT-006",
      title: "Tool missing or overly short description",
      category: "health",
      defaultSeverity: "low",
      defaultConfidence: "high",
      description:
        "A tool has no description or a description shorter than the configured minimum length.",
      rationale:
        "Models rely on tool descriptions to decide when and how to call tools; empty or vague descriptions cause missed or incorrect tool calls.",
      remediation:
        "Write a clear, concise description explaining what the tool does and when to use it.",
      exampleBad: 'description: "" or "run"',
      exampleGood: 'description: "Searches repository issues by state and label."',
      limitations:
        "Character length is a simple proxy for clarity; adjust thresholds.minToolDescriptionChars if needed.",
      docsUrl: makeDocsUrl("MCPD-HLT-006"),
    },
    evaluate(ctx: AnalysisContext): Finding[] {
      const minChars = ctx.config.thresholds.minToolDescriptionChars;
      const findings: Finding[] = [];
      for (const probe of ctx.probes) {
        if (probe.status !== "ok") continue;
        for (const tool of probe.tools) {
          const desc = (tool.description ?? "").trim();
          if (desc.length < minChars) {
            findings.push({
              ruleId: "MCPD-HLT-006",
              severity: "low",
              confidence: "high",
              category: "health",
              server: probe.serverName,
              client: probe.client,
              location: { file: probe.sourceFile, tool: tool.name },
              message: `Tool '${tool.name}' on '${probe.serverName}' has ${desc.length === 0 ? "no description" : `an overly short description (${desc.length} chars < ${minChars})`}.`,
              evidence: desc.length === 0 ? "<empty>" : sanitizeTerminalText(desc, 60),
              remediation: "Add a clear, specific description explaining purpose and parameters.",
              docs: makeDocsUrl("MCPD-HLT-006"),
            });
          }
        }
      }
      return findings;
    },
  },
  {
    meta: {
      id: "MCPD-HLT-007",
      title: "Slow MCP server startup or listing latency",
      category: "health",
      defaultSeverity: "low",
      defaultConfidence: "high",
      description:
        "Server connection/initialization or capability listing latency exceeded configured thresholds.",
      rationale: "Slow MCP servers stall client startup and degrade interactive responsiveness.",
      remediation:
        "Pre-bundle or pre-install the server rather than running dynamic installers at launch, and avoid heavy I/O during `initialize`.",
      exampleBad: "connectMs: 4500ms (threshold 3000ms)",
      exampleGood: "connectMs: 120ms, listMs: 15ms",
      limitations:
        "Single-run probe timings can fluctuate under heavy CPU load or cold OS disk caches.",
      docsUrl: makeDocsUrl("MCPD-HLT-007"),
    },
    evaluate(ctx: AnalysisContext): Finding[] {
      const { slowConnectMs, slowListMs } = ctx.config.thresholds;
      const findings: Finding[] = [];
      for (const probe of ctx.probes) {
        if (probe.status !== "ok") continue;
        if (probe.timings.connectMs > slowConnectMs || probe.timings.listMs > slowListMs) {
          findings.push({
            ruleId: "MCPD-HLT-007",
            severity: "low",
            confidence: "high",
            category: "health",
            server: probe.serverName,
            client: probe.client,
            location: { file: probe.sourceFile },
            message: `Server '${probe.serverName}' is slow (connect ${probe.timings.connectMs}ms / list ${probe.timings.listMs}ms; thresholds ${slowConnectMs}ms / ${slowListMs}ms).`,
            evidence: `connect=${probe.timings.connectMs}ms, list=${probe.timings.listMs}ms`,
            remediation:
              "Pre-install server packages locally and defer expensive initialization until tool invocation.",
            docs: makeDocsUrl("MCPD-HLT-007"),
          });
        }
      }
      return findings;
    },
  },
  {
    meta: {
      id: "MCPD-HLT-008",
      title: "Non-protocol noise written to stdout",
      category: "health",
      defaultSeverity: "medium",
      defaultConfidence: "high",
      description:
        "A stdio MCP server emitted non-JSON-RPC output to stdout, corrupting protocol framing.",
      rationale:
        "In MCP stdio transport, stdout is reserved exclusively for newline-delimited JSON-RPC messages; banner logs or `console.log()` calls break clients.",
      remediation:
        "Route all diagnostic logs to `stderr` (`console.error` / `sys.stderr`) instead of `stdout`.",
      exampleBad: 'console.log("Server listening..."); // written to stdout',
      exampleGood: 'console.error("Server listening..."); // written to stderr',
      limitations:
        "Detects stdout parse errors observed during the probe session; noise emitted only during specific tool calls is not triggered by `tools/list`.",
      docsUrl: makeDocsUrl("MCPD-HLT-008"),
    },
    evaluate(ctx: AnalysisContext): Finding[] {
      const findings: Finding[] = [];
      for (const probe of ctx.probes) {
        if (probe.nonProtocolStdoutLines.length > 0) {
          findings.push({
            ruleId: "MCPD-HLT-008",
            severity: "medium",
            confidence: "high",
            category: "health",
            server: probe.serverName,
            client: probe.client,
            location: { file: probe.sourceFile },
            message: `Server '${probe.serverName}' wrote ${probe.nonProtocolStdoutLines.length} non-JSON-RPC line(s) to stdout.`,
            evidence: sanitizeTerminalText(probe.nonProtocolStdoutLines[0] ?? "", 140),
            remediation: "Send all server logs to stderr instead of stdout.",
            docs: makeDocsUrl("MCPD-HLT-008"),
          });
        }
      }
      return findings;
    },
  },
  {
    meta: {
      id: "MCPD-HLT-009",
      title: "Remote server requires authentication",
      category: "health",
      defaultSeverity: "info",
      defaultConfidence: "high",
      description:
        "A remote MCP server responded with HTTP 401/403 (authentication required) rather than a server error.",
      rationale:
        "Distinguishes healthy auth-gated remote endpoints from broken or unreachable servers.",
      remediation:
        "Provide credentials via `${ENV_VAR}` headers in your client config or complete the client's OAuth sign-in flow.",
      exampleBad: "Reporting HTTP 401 as a broken server crash.",
      exampleGood: "Informational notice that auth is required to enumerate tools.",
      limitations:
        "Tools behind unauthenticated 401/403 endpoints cannot be inspected without valid credentials.",
      docsUrl: makeDocsUrl("MCPD-HLT-009"),
    },
    evaluate(ctx: AnalysisContext): Finding[] {
      const findings: Finding[] = [];
      for (const probe of ctx.probes) {
        if (probe.status === "auth_required") {
          findings.push({
            ruleId: "MCPD-HLT-009",
            severity: "info",
            confidence: "high",
            category: "health",
            server: probe.serverName,
            client: probe.client,
            location: { file: probe.sourceFile },
            message: `Remote server '${probe.serverName}' requires authentication (HTTP 401/403).`,
            evidence: sanitizeTerminalText(probe.errorMessage ?? "401/403 Unauthorized", 120),
            remediation:
              "Authenticate in your MCP client or configure authorization headers via environment variable references.",
            docs: makeDocsUrl("MCPD-HLT-009"),
          });
        }
      }
      return findings;
    },
  },
  {
    meta: {
      id: "MCPD-HLT-010",
      title: "Invalid tool name",
      category: "health",
      defaultSeverity: "medium",
      defaultConfidence: "high",
      description:
        "A tool name contains invalid characters or exceeds 64 characters (`^[a-zA-Z0-9_-]{1,64}$`).",
      rationale:
        "Major LLM APIs (including Anthropic and OpenAI) enforce `^[a-zA-Z0-9_-]{1,64}$` on function/tool names and reject requests otherwise.",
      remediation:
        "Rename the tool using only ASCII letters, digits, underscores, and hyphens (1–64 characters).",
      exampleBad: '"search issues (v2)" or a 75-character tool name',
      exampleGood: '"search_issues_v2"',
      limitations:
        "Some clients sanitize or prefix tool names automatically, which can mask or worsen length limits.",
      docsUrl: makeDocsUrl("MCPD-HLT-010"),
    },
    evaluate(ctx: AnalysisContext): Finding[] {
      const findings: Finding[] = [];
      for (const probe of ctx.probes) {
        if (probe.status !== "ok") continue;
        for (const tool of probe.tools) {
          if (!VALID_TOOL_NAME_RE.test(tool.name)) {
            findings.push({
              ruleId: "MCPD-HLT-010",
              severity: "medium",
              confidence: "high",
              category: "health",
              server: probe.serverName,
              client: probe.client,
              location: { file: probe.sourceFile, tool: tool.name },
              message: `Tool name '${sanitizeTerminalText(tool.name, 80)}' on '${probe.serverName}' violates ^[a-zA-Z0-9_-]{1,64}$ (length ${tool.name.length}).`,
              evidence: sanitizeTerminalText(tool.name, 80),
              remediation:
                "Rename the tool to use only `[a-zA-Z0-9_-]` and stay within 64 characters.",
              docs: makeDocsUrl("MCPD-HLT-010"),
            });
          }
        }
      }
      return findings;
    },
  },
];
