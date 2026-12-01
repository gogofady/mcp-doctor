import { z } from "zod";
import { SEVERITY_ORDER } from "../types.js";

const SeveritySchema = z.enum(SEVERITY_ORDER);

const ServerPolicySchema = z.strictObject({
  allowedUnpinned: z.boolean().optional(),
  allowInsecure: z.boolean().optional(),
  maxTokens: z.number().int().positive().optional(),
  ignoredRules: z.array(z.string().min(1)).optional(),
  envAllowlist: z.array(z.string().min(1)).optional(),
});

const BudgetsSchema = z.strictObject({
  maxTokensPerServer: z.number().int().positive().default(4000),
  maxTotalTokens: z.number().int().positive().default(15000),
  maxTokensPerTool: z.number().int().positive().default(1000),
  maxToolsPerServer: z.number().int().positive().default(25),
});

const ThresholdsSchema = z.strictObject({
  slowConnectMs: z.number().int().positive().default(3000),
  slowListMs: z.number().int().positive().default(2000),
  minToolDescriptionChars: z.number().int().nonnegative().default(10),
  duplicateSimilarity: z.number().min(0).max(1).default(0.75),
});

export const DoctorConfigSchema = z.strictObject({
  $schema: z.string().optional(),
  contextWindow: z.number().int().positive().default(200000),
  tokenizer: z.enum(["heuristic", "tiktoken"]).default("heuristic"),
  failOn: SeveritySchema.optional(),
  budgets: BudgetsSchema.default({
    maxTokensPerServer: 4000,
    maxTotalTokens: 15000,
    maxTokensPerTool: 1000,
    maxToolsPerServer: 25,
  }),
  thresholds: ThresholdsSchema.default({
    slowConnectMs: 3000,
    slowListMs: 2000,
    minToolDescriptionChars: 10,
    duplicateSimilarity: 0.75,
  }),
  severityOverrides: z.record(z.string(), SeveritySchema).default({}),
  ignoredRules: z.array(z.string().min(1)).default([]),
  ignoredServers: z.array(z.string().min(1)).default([]),
  servers: z.record(z.string(), ServerPolicySchema).default({}),
});

export type DoctorConfig = z.infer<typeof DoctorConfigSchema>;
export type ServerPolicy = z.infer<typeof ServerPolicySchema>;

export const DEFAULT_CONFIG: DoctorConfig = DoctorConfigSchema.parse({});

export function generateConfigJsonSchema(): Record<string, unknown> {
  const schema = z.toJSONSchema(DoctorConfigSchema);
  return {
    ...schema,
    title: "mcp-doctor configuration",
    description: "Configuration schema for .mcp-doctor.json",
  };
}
