import fs from "node:fs";
import path from "node:path";
import { Ajv } from "ajv";
import addFormats from "ajv-formats";
import { describe, expect, it } from "vitest";
import {
  buildDoctorReport,
  DoctorReportZodSchema,
  formatHtmlReport,
  formatJsonReport,
  formatMarkdownReport,
  formatReport,
  formatSarifReport,
  formatTerminalReport,
  generateReportJsonSchema,
} from "../../src/report/index.js";
import * as publicApi from "../../src/index.js";
import { HeuristicTokenEstimator } from "../../src/tokens/estimator.js";
import { buildTokenFootprint } from "../../src/tokens/footprint.js";
import type { DiscoveredServer, Finding } from "../../src/types.js";

describe("reports, schemas, and security output hardening", () => {
  const fuzzSecrets = [
    ["sk", "ant", "api03", "fuzzSecretToken1234567890"].join("-"),
    ["ghp", "fuzzSecretToken1234567890abcdefgh"].join("_"),
    ["AKIA", "IOSFODNN7FUZZKEY"].join(""),
    ["xoxb", "1234567890", "1234567890", "fuzzSlackToken"].join("-"),
    [
      "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9",
      "eyJzdWIiOiIxMjM0NTY3ODkwIn0",
      "fuzzSignature12345",
    ].join("."),
  ];

  const xssAndAnsiPayload =
    '\u001b[31m\u001b]0;spoof\u0007<script>alert("xss")</script><img src=x onerror="alert(1)">';

  const secret0 = fuzzSecrets[0] ?? "";
  const secret1 = fuzzSecrets[1] ?? "";
  const secret2 = fuzzSecrets[2] ?? "";
  const secret3 = fuzzSecrets[3] ?? "";
  const secret4 = fuzzSecrets[4] ?? "";

  function makeReportWithHostileData() {
    const srv: DiscoveredServer = {
      id: "s1",
      name: `srv-${xssAndAnsiPayload}`,
      client: "claude-code",
      sourceFile: ".mcp.json",
      jsonPath: "mcpServers.srv",
      transport: "stdio",
      command: "node",
      args: ["--token", secret0, `--api-key=${secret1}`],
      env: {
        ANTHROPIC_API_KEY: secret0,
        GITHUB_TOKEN: secret1,
        AWS_ACCESS_KEY_ID: secret2,
        SLACK_BOT_TOKEN: secret3,
        SAFE_REF: "${MY_ENV_VAR}",
      },
      headers: {
        Authorization: `Bearer ${secret4}`,
      },
      rawEntry: {},
    };

    const findings: Finding[] = [
      {
        ruleId: "MCPD-SEC-002",
        severity: "critical",
        confidence: "high",
        category: "security",
        server: srv.name,
        client: "claude-code",
        location: { file: ".mcp.json", line: 3, column: 5, tool: xssAndAnsiPayload },
        message: `Hostile tool text ${xssAndAnsiPayload} leaked ${secret0}`,
        evidence: `Bearer ${secret4}`,
        remediation: "Remove untrusted tool.",
        docs: "docs/RULES.md#mcpd-sec-002",
      },
    ];

    const { footprint } = buildTokenFootprint({
      servers: [srv],
      probes: [
        {
          serverId: srv.id,
          serverName: srv.name,
          client: "claude-code",
          sourceFile: ".mcp.json",
          transport: "stdio",
          status: "ok",
          protocolVersion: "2025-11-25",
          tools: [
            {
              name: "tool_1",
              description: "Normal description",
              inputSchema: { type: "object", properties: {} },
            },
          ],
          resourcesCount: 0,
          promptsCount: 0,
          nonProtocolStdoutLines: [],
          timings: { connectMs: 12, initializeMs: 12, listMs: 8, totalMs: 20 },
        },
      ],
      estimator: new HeuristicTokenEstimator(),
      contextWindow: 200000,
    });

    return buildDoctorReport({
      version: "0.1.0",
      mode: "probe",
      discovery: {
        scannedFiles: [{ path: ".mcp.json", client: "claude-code", status: "ok", serverCount: 1 }],
        parseErrors: [],
        servers: [srv],
      },
      probes: [
        {
          serverId: srv.id,
          serverName: srv.name,
          client: "claude-code",
          sourceFile: ".mcp.json",
          transport: "stdio",
          status: "ok",
          protocolVersion: "2025-11-25",
          tools: [],
          resourcesCount: 0,
          promptsCount: 0,
          nonProtocolStdoutLines: [`noise ${secret2}`],
          stderrSnippet: `err ${secret3}`,
          timings: { connectMs: 12, initializeMs: 12, listMs: 8, totalMs: 20 },
        },
      ],
      tokenFootprint: footprint,
      findings,
      failOn: "high",
      generatedAt: "2026-12-01T00:00:00.000Z",
    });
  }

  it("validates JSON output against Zod schema and SARIF output against official SARIF 2.1.0 JSON Schema", async () => {
    const report = makeReportWithHostileData();

    const jsonText = formatJsonReport(report);
    const parsedJson = JSON.parse(jsonText);
    expect(() => DoctorReportZodSchema.parse(parsedJson)).not.toThrow();

    const sarifText = formatSarifReport(report);
    const parsedSarif = JSON.parse(sarifText);
    const sarifSchemaPath = path.resolve(process.cwd(), "test/schemas/sarif-2.1.0.schema.json");
    let sarifSchema: Record<string, unknown>;
    if (fs.existsSync(sarifSchemaPath)) {
      sarifSchema = JSON.parse(fs.readFileSync(sarifSchemaPath, "utf8")) as Record<string, unknown>;
    } else {
      const response = await fetch("https://json.schemastore.org/sarif-2.1.0.json");
      if (!response.ok) {
        throw new Error(`Failed to fetch SARIF 2.1.0 schema: HTTP ${response.status}`);
      }
      sarifSchema = (await response.json()) as Record<string, unknown>;
    }

    const ajv = new Ajv({ allErrors: true, strict: false });
    (addFormats as unknown as (a: Ajv) => void)(ajv);
    const validate = ajv.compile(sarifSchema);
    const ok = validate(parsedSarif);
    expect(validate.errors).toBeNull();
    expect(ok).toBe(true);
  });

  it("strips ANSI escapes in terminal, escapes HTML/XSS with strict CSP, and never leaks secrets across all 5 formats", () => {
    const report = makeReportWithHostileData();

    const outputs = {
      terminal: formatTerminalReport(report, { color: false, verbose: true }),
      json: formatJsonReport(report),
      sarif: formatSarifReport(report),
      html: formatHtmlReport(report),
      markdown: formatMarkdownReport(report),
    };

    // Secrets must NEVER appear in ANY output format
    for (const [fmt, text] of Object.entries(outputs)) {
      for (const secret of fuzzSecrets) {
        expect(text, `Secret leaked in ${fmt}`).not.toContain(secret);
      }
      expect(text, `Expected REDACTED marker in ${fmt}`).toContain("***REDACTED***");
    }

    // Safe reference preserved in JSON
    expect(outputs.json).toContain("${MY_ENV_VAR}");

    // Terminal output must contain zero raw ESC (\x1b) bytes
    expect(outputs.terminal).not.toContain("\u001b");

    // HTML output must neutralize <script> / onerror and include strict CSP
    expect(outputs.html).toContain("Content-Security-Policy");
    expect(outputs.html).not.toContain('<script>alert("xss")</script>');
    expect(outputs.html).not.toContain('<img src=x onerror="alert(1)">');
    expect(outputs.html).toContain("&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;");

    // formatReport dispatcher + schema generator + public API exports
    expect(formatReport(report, "json")).toBe(outputs.json);
    expect(formatReport(report, "sarif")).toBe(outputs.sarif);
    expect(formatReport(report, "html")).toBe(outputs.html);
    expect(formatReport(report, "markdown")).toBe(outputs.markdown);
    expect(formatReport(report, "terminal", { color: false })).toContain("mcp-doctor");
    expect(generateReportJsonSchema()).toHaveProperty("properties");
    expect(publicApi.PACKAGE_VERSION).toBe("0.1.1");
  });

  it("renders empty static reports and all severity badges cleanly", () => {
    const cleanReport = buildDoctorReport({
      version: "0.1.0",
      mode: "scan",
      discovery: {
        scannedFiles: [{ path: ".mcp.json", client: "claude-code", status: "ok", serverCount: 0 }],
        parseErrors: [],
        servers: [],
      },
      probes: [],
      tokenFootprint: {
        isEstimate: true,
        tokenizer: "heuristic",
        marginOfErrorNote: "Estimate",
        contextWindow: 200000,
        totalEstimatedTokens: 0,
        percentOfContextWindow: 0,
        liveDataAvailable: false,
        servers: [],
        topTools: [],
        recommendations: [],
      },
      findings: [
        {
          ruleId: "MCPD-HLT-009",
          severity: "info",
          confidence: "high",
          category: "health",
          location: {},
          message: "Info check",
          remediation: "None",
          docs: "docs/RULES.md#mcpd-hlt-009",
        },
        {
          ruleId: "MCPD-HLT-006",
          severity: "low",
          confidence: "high",
          category: "health",
          location: {},
          message: "Low check",
          remediation: "Fix",
          docs: "docs/RULES.md#mcpd-hlt-006",
        },
        {
          ruleId: "MCPD-SEC-006",
          severity: "medium",
          confidence: "high",
          category: "security",
          location: {},
          message: "Med check",
          remediation: "Pin",
          docs: "docs/RULES.md#mcpd-sec-006",
        },
        {
          ruleId: "MCPD-SEC-007",
          severity: "high",
          confidence: "high",
          category: "security",
          location: {},
          message: "High check",
          remediation: "Env",
          docs: "docs/RULES.md#mcpd-sec-007",
        },
      ],
      failOn: "critical",
      generatedAt: "2026-12-01T00:00:00.000Z",
    });

    const termColor = formatTerminalReport(cleanReport, { color: true, verbose: false });
    expect(termColor).toContain("PASS");
    expect(
      formatTerminalReport({ ...cleanReport, findings: [] }, { color: false, quiet: true }),
    ).toContain("mcp-doctor");
    expect(
      formatTerminalReport({ ...cleanReport, findings: [] }, { color: false, quiet: false }),
    ).toContain("No findings reported.");
    expect(formatMarkdownReport({ ...cleanReport, findings: [] })).toContain("Static scan only");
    const escMd = formatMarkdownReport({
      ...cleanReport,
      findings: [
        {
          ruleId: "MCPD-SEC-007",
          severity: "high",
          confidence: "high",
          category: "security",
          server: "srv\\a|b",
          location: {},
          message: "backslash\\and|pipe",
          remediation: "Fix",
          docs: "docs/RULES.md#mcpd-sec-007",
        },
      ],
    });
    expect(escMd).toContain("srv\\\\a\\|b");
    expect(escMd).toContain("backslash\\\\and\\|pipe");
    expect(formatHtmlReport({ ...cleanReport, findings: [] })).toContain("No findings.");
    expect(formatSarifReport(cleanReport)).toContain("MCPD-HLT-009");
  });
});
