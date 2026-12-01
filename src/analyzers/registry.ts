import type { RuleMetadata } from "../types.js";
import { CONTEXT_RULES } from "./context.js";
import { HEALTH_RULES } from "./health.js";
import { SECURITY_RULES } from "./security.js";
import type { RegisteredRule } from "./types.js";

export const ALL_RULES: readonly RegisteredRule[] = [
  ...CONTEXT_RULES,
  ...SECURITY_RULES,
  ...HEALTH_RULES,
];

const RULE_MAP = new Map<string, RegisteredRule>(ALL_RULES.map((r) => [r.meta.id, r]));

export function getAllRuleMetadata(): RuleMetadata[] {
  return ALL_RULES.map((r) => r.meta);
}

export function getRuleById(ruleId: string): RegisteredRule | undefined {
  return RULE_MAP.get(ruleId.toUpperCase());
}
