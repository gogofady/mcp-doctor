import { z } from "zod";
import type {
  DiscoveryResult,
  DoctorReport,
  Finding,
  ReportSummary,
  ServerProbeResult,
  Severity,
  TokenFootprintReport,
} from "../types.js";
import { SEVERITY_ORDER, severityRank } from "../types.js";
import { redactArgs, redactRecord, redactText } from "../util/redact.js";

export const REPORT_SCHEMA_VERSION = "1.0.0" as const;

export interface BuildReportInput {
  version: string;
  mode: DoctorReport["mode"];
  discovery: DiscoveryResult;
  probes: ServerProbeResult[];
  tokenFootprint: TokenFootprintReport;
  findings: Finding[];
  failOn: Severity;
  generatedAt?: string | undefined;
}

function redactFinding(finding: Finding): Finding {
  return {
    ...finding,
    message: redactText(finding.message),
    evidence: finding.evidence !== undefined ? redactText(finding.evidence) : undefined,
  };
}

function redactProbe(probe: ServerProbeResult): ServerProbeResult {
  return {
    ...probe,
    errorMessage: probe.errorMessage !== undefined ? redactText(probe.errorMessage) : undefined,
    stderrSnippet: probe.stderrSnippet !== undefined ? redactText(probe.stderrSnippet) : undefined,
    nonProtocolStdoutLines: probe.nonProtocolStdoutLines.map((l) => redactText(l)),
  };
}

/**
 * Builds the canonical DoctorReport with all secrets redacted across discovery, probes, and findings.
 */
export function buildDoctorReport(input: BuildReportInput): DoctorReport {
  const bySeverity: Record<Severity, number> = {
    info: 0,
    low: 0,
    medium: 0,
    high: 0,
    critical: 0,
  };

  const sortedFindings = [...input.findings]
    .map(redactFinding)
    .sort(
      (a, b) =>
        severityRank(b.severity) - severityRank(a.severity) || a.ruleId.localeCompare(b.ruleId),
    );

  const threshold = severityRank(input.failOn);
  let failed = false;

  for (const f of sortedFindings) {
    bySeverity[f.severity]++;
    if (severityRank(f.severity) >= threshold) {
      failed = true;
    }
  }

  const summary: ReportSummary = {
    serversDiscovered: input.discovery.servers.length,
    serversProbed: input.probes.filter((p) => p.status !== "skipped").length,
    totalFindings: sortedFindings.length,
    bySeverity,
    failOn: input.failOn,
    failed,
  };

  return {
    schemaVersion: REPORT_SCHEMA_VERSION,
    tool: {
      name: "mcp-doctor",
      version: input.version,
    },
    generatedAt: input.generatedAt ?? new Date().toISOString(),
    mode: input.mode,
    summary,
    discovery: {
      scannedFiles: input.discovery.scannedFiles,
      parseErrors: input.discovery.parseErrors,
      servers: input.discovery.servers.map((s) => ({
        id: s.id,
        name: s.name,
        client: s.client,
        sourceFile: s.sourceFile,
        jsonPath: s.jsonPath,
        transport: s.transport,
        command: s.command,
        args: redactArgs(s.args),
        env: redactRecord(s.env),
        url: s.url !== undefined ? redactText(s.url) : undefined,
        headers: redactRecord(s.headers),
        disabled: s.disabled,
      })),
    },
    tokenFootprint: input.tokenFootprint,
    probes: input.probes.map(redactProbe),
    findings: sortedFindings,
  };
}

const SeverityZ = z.enum(SEVERITY_ORDER);

export const DoctorReportZodSchema = z.object({
  schemaVersion: z.literal("1.0.0"),
  tool: z.object({
    name: z.literal("mcp-doctor"),
    version: z.string(),
  }),
  generatedAt: z.string(),
  mode: z.enum(["scan", "probe", "lint", "snapshot"]),
  summary: z.object({
    serversDiscovered: z.number().int().nonnegative(),
    serversProbed: z.number().int().nonnegative(),
    totalFindings: z.number().int().nonnegative(),
    bySeverity: z.record(SeverityZ, z.number().int().nonnegative()),
    failOn: SeverityZ,
    failed: z.boolean(),
  }),
  discovery: z.object({
    scannedFiles: z.array(
      z.object({
        path: z.string(),
        client: z.string(),
        status: z.enum(["ok", "malformed", "empty"]),
        serverCount: z.number().int().nonnegative(),
      }),
    ),
    parseErrors: z.array(
      z.object({
        path: z.string(),
        client: z.string(),
        message: z.string(),
        line: z.number().int().positive(),
        column: z.number().int().positive(),
      }),
    ),
    servers: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        client: z.string(),
        sourceFile: z.string(),
        jsonPath: z.string(),
        transport: z.enum(["stdio", "http", "sse"]),
        command: z.string().optional(),
        args: z.array(z.string()).optional(),
        env: z.record(z.string(), z.string()).optional(),
        url: z.string().optional(),
        headers: z.record(z.string(), z.string()).optional(),
        disabled: z.boolean().optional(),
      }),
    ),
  }),
  tokenFootprint: z.object({
    isEstimate: z.literal(true),
    tokenizer: z.enum(["heuristic", "tiktoken"]),
    marginOfErrorNote: z.string(),
    contextWindow: z.number().int().positive(),
    totalEstimatedTokens: z.number().int().nonnegative(),
    percentOfContextWindow: z.number().nonnegative(),
    liveDataAvailable: z.boolean(),
    servers: z.array(
      z.object({
        serverId: z.string(),
        serverName: z.string(),
        client: z.string(),
        toolCount: z.number().int().nonnegative(),
        estimatedTokens: z.number().int().nonnegative(),
        percentOfContextWindow: z.number().nonnegative(),
        largestTool: z
          .object({
            name: z.string(),
            tokens: z.number().int().nonnegative(),
          })
          .optional(),
      }),
    ),
    topTools: z.array(
      z.object({
        serverId: z.string(),
        serverName: z.string(),
        toolName: z.string(),
        tokens: z.number().int().nonnegative(),
        chars: z.number().int().nonnegative(),
      }),
    ),
    recommendations: z.array(
      z.object({
        serverName: z.string().optional(),
        message: z.string(),
        potentialTokenSavings: z.number().int().nonnegative(),
      }),
    ),
  }),
  probes: z.array(z.record(z.string(), z.unknown())),
  findings: z.array(
    z.object({
      ruleId: z.string(),
      severity: SeverityZ,
      confidence: z.enum(["low", "medium", "high"]),
      category: z.enum(["context", "security", "health", "config"]),
      server: z.string().optional(),
      client: z.string().optional(),
      location: z.object({
        file: z.string().optional(),
        jsonPath: z.string().optional(),
        tool: z.string().optional(),
        line: z.number().int().optional(),
        column: z.number().int().optional(),
      }),
      message: z.string(),
      evidence: z.string().optional(),
      remediation: z.string(),
      docs: z.string(),
    }),
  ),
});

export function generateReportJsonSchema(): Record<string, unknown> {
  const schema = z.toJSONSchema(DoctorReportZodSchema);
  return {
    ...schema,
    title: "mcp-doctor report",
    description: "JSON output schema (schemaVersion 1.0.0) for mcp-doctor",
  };
}
