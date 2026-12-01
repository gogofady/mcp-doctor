import type { BaselineLockfile } from "../baseline/lockfile.js";
import type { DoctorConfig } from "../config/schema.js";
import type {
  DiscoveryResult,
  Finding,
  RuleMetadata,
  ServerProbeResult,
  TokenFootprintReport,
  ToolTokenEstimate,
} from "../types.js";

export interface AnalysisContext {
  discovery: DiscoveryResult;
  probes: ServerProbeResult[];
  footprint: TokenFootprintReport;
  toolsByServerId: Map<string, ToolTokenEstimate[]>;
  baseline?: BaselineLockfile | undefined;
  config: DoctorConfig;
}

export interface RegisteredRule {
  meta: RuleMetadata;
  evaluate: (ctx: AnalysisContext) => Finding[];
}

export function makeDocsUrl(ruleId: string): string {
  return `docs/RULES.md#${ruleId.toLowerCase()}`;
}
