import type { Finding } from "../types.js";
import { ALL_RULES } from "./registry.js";
import type { AnalysisContext } from "./types.js";

export interface RunAnalyzersOptions {
  ignoredRules?: string[] | undefined;
}

/**
 * Executes all registered rules against the analysis context and applies config/CLI filters and severity overrides.
 */
export function runAnalyzers(ctx: AnalysisContext, options: RunAnalyzersOptions = {}): Finding[] {
  const globalIgnored = new Set([
    ...ctx.config.ignoredRules.map((r) => r.toUpperCase()),
    ...(options.ignoredRules ?? []).map((r) => r.toUpperCase()),
  ]);

  const rawFindings: Finding[] = [];
  for (const rule of ALL_RULES) {
    if (globalIgnored.has(rule.meta.id)) {
      continue;
    }
    const produced = rule.evaluate(ctx);
    for (const finding of produced) {
      const serverIgnored = finding.server
        ? new Set(
            (ctx.config.servers[finding.server]?.ignoredRules ?? []).map((r) => r.toUpperCase()),
          )
        : undefined;
      if (serverIgnored?.has(finding.ruleId)) {
        continue;
      }

      const override = ctx.config.severityOverrides[finding.ruleId];
      rawFindings.push(override ? { ...finding, severity: override } : finding);
    }
  }

  return rawFindings;
}
