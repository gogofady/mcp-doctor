export type Severity = "info" | "low" | "medium" | "high" | "critical";

export type Confidence = "low" | "medium" | "high";

export type RuleCategory = "context" | "security" | "health" | "config";

export type ClientName =
  "claude-desktop" | "claude-code" | "cursor" | "vscode" | "windsurf" | "custom";

export type TransportKind = "stdio" | "http" | "sse";

export type OutputFormat = "terminal" | "json" | "sarif" | "html" | "markdown";

export type TokenizerMode = "heuristic" | "tiktoken";

export interface DiscoveredServer {
  id: string;
  name: string;
  client: ClientName;
  sourceFile: string;
  jsonPath: string;
  transport: TransportKind;
  command?: string | undefined;
  args?: string[] | undefined;
  env?: Record<string, string> | undefined;
  cwd?: string | undefined;
  url?: string | undefined;
  headers?: Record<string, string> | undefined;
  disabled?: boolean | undefined;
  rawType?: string | undefined;
  rawEntry: Record<string, unknown>;
}

export interface ScannedFileSummary {
  path: string;
  client: ClientName;
  status: "ok" | "malformed" | "empty";
  serverCount: number;
}

export interface ConfigParseError {
  path: string;
  client: ClientName;
  message: string;
  line: number;
  column: number;
}

export interface DiscoveryResult {
  servers: DiscoveredServer[];
  scannedFiles: ScannedFileSummary[];
  parseErrors: ConfigParseError[];
}

export interface McpToolInfo {
  name: string;
  title?: string | undefined;
  description?: string | undefined;
  inputSchema?: Record<string, unknown> | undefined;
  outputSchema?: Record<string, unknown> | undefined;
  annotations?: Record<string, unknown> | undefined;
}

export type ProbeFailureCategory =
  | "command_not_found"
  | "exited_early"
  | "handshake_timeout"
  | "protocol_error"
  | "auth_required"
  | "invalid_response"
  | "insecure_url"
  | "connection_refused"
  | "unknown_error";

export interface ProbeTimings {
  connectMs: number;
  initializeMs: number;
  listMs: number;
  totalMs: number;
}

export interface ServerProbeResult {
  serverId: string;
  serverName: string;
  client: ClientName;
  sourceFile: string;
  transport: TransportKind;
  status: "ok" | "failed" | "auth_required" | "skipped";
  failureCategory?: ProbeFailureCategory | undefined;
  errorMessage?: string | undefined;
  protocolVersion?: string | undefined;
  serverInfo?: { name?: string | undefined; version?: string | undefined } | undefined;
  capabilities?: Record<string, unknown> | undefined;
  instructions?: string | undefined;
  tools: McpToolInfo[];
  resourcesCount: number;
  promptsCount: number;
  nonProtocolStdoutLines: string[];
  stderrSnippet?: string | undefined;
  paginationWarning?: string | undefined;
  timings: ProbeTimings;
}

export interface ToolTokenEstimate {
  serverId: string;
  serverName: string;
  toolName: string;
  tokens: number;
  chars: number;
}

export interface ServerTokenSummary {
  serverId: string;
  serverName: string;
  client: ClientName;
  toolCount: number;
  estimatedTokens: number;
  percentOfContextWindow: number;
  largestTool?: { name: string; tokens: number } | undefined;
}

export interface ContextRecommendation {
  serverName?: string | undefined;
  message: string;
  potentialTokenSavings: number;
}

export interface TokenFootprintReport {
  isEstimate: true;
  tokenizer: TokenizerMode;
  marginOfErrorNote: string;
  contextWindow: number;
  totalEstimatedTokens: number;
  percentOfContextWindow: number;
  liveDataAvailable: boolean;
  servers: ServerTokenSummary[];
  topTools: ToolTokenEstimate[];
  recommendations: ContextRecommendation[];
}

export interface FindingLocation {
  file?: string | undefined;
  jsonPath?: string | undefined;
  tool?: string | undefined;
  line?: number | undefined;
  column?: number | undefined;
}

export interface Finding {
  ruleId: string;
  severity: Severity;
  confidence: Confidence;
  category: RuleCategory;
  server?: string | undefined;
  client?: ClientName | undefined;
  location: FindingLocation;
  message: string;
  evidence?: string | undefined;
  remediation: string;
  docs: string;
}

export interface RuleMetadata {
  id: string;
  title: string;
  category: RuleCategory;
  defaultSeverity: Severity;
  defaultConfidence: Confidence;
  description: string;
  rationale: string;
  remediation: string;
  exampleBad: string;
  exampleGood: string;
  limitations: string;
  docsUrl: string;
}

export interface ReportSummary {
  serversDiscovered: number;
  serversProbed: number;
  totalFindings: number;
  bySeverity: Record<Severity, number>;
  failOn: Severity;
  failed: boolean;
}

export interface DoctorReport {
  schemaVersion: "1.0.0";
  tool: {
    name: "mcp-doctor";
    version: string;
  };
  generatedAt: string;
  mode: "scan" | "probe" | "lint" | "snapshot";
  summary: ReportSummary;
  discovery: {
    scannedFiles: ScannedFileSummary[];
    parseErrors: ConfigParseError[];
    servers: {
      id: string;
      name: string;
      client: ClientName;
      sourceFile: string;
      jsonPath: string;
      transport: TransportKind;
      command?: string | undefined;
      args?: string[] | undefined;
      env?: Record<string, string> | undefined;
      url?: string | undefined;
      headers?: Record<string, string> | undefined;
      disabled?: boolean | undefined;
    }[];
  };
  tokenFootprint: TokenFootprintReport;
  probes: ServerProbeResult[];
  findings: Finding[];
}

export const SEVERITY_ORDER: readonly Severity[] = [
  "info",
  "low",
  "medium",
  "high",
  "critical",
] as const;

export function severityRank(severity: Severity): number {
  return SEVERITY_ORDER.indexOf(severity);
}
