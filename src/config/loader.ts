import fs from "node:fs";
import path from "node:path";
import { parse as parseJsonc, printParseErrorCode, type ParseError } from "jsonc-parser";
import { DEFAULT_CONFIG, DoctorConfigSchema, type DoctorConfig } from "./schema.js";

export interface LoadedConfig {
  config: DoctorConfig;
  sourcePath?: string | undefined;
}

export class ConfigValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigValidationError";
  }
}

function formatJsoncErrors(raw: string, errors: ParseError[]): string {
  return errors
    .map((err) => {
      const prefix = raw.slice(0, err.offset);
      const lines = prefix.split(/\r?\n/);
      const line = lines.length;
      const col = (lines[lines.length - 1]?.length ?? 0) + 1;
      return `${printParseErrorCode(err.error)} at ${line}:${col}`;
    })
    .join("; ");
}

function parseRawConfig(rawObj: unknown, sourcePath: string): DoctorConfig {
  const result = DoctorConfigSchema.safeParse(rawObj);
  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `${issue.path.join(".") || "<root>"}: ${issue.message}`)
      .join("; ");
    throw new ConfigValidationError(
      `Invalid mcp-doctor configuration in ${sourcePath}: ${details}`,
    );
  }
  return result.data;
}

/**
 * Loads configuration from `.mcp-doctor.json` (or `package.json` `"mcp-doctor"` key) in cwd.
 */
export function loadDoctorConfig(cwd = process.cwd(), explicitPath?: string): LoadedConfig {
  if (explicitPath) {
    const resolved = path.resolve(cwd, explicitPath);
    if (!fs.existsSync(resolved)) {
      throw new ConfigValidationError(`Configuration file not found: ${resolved}`);
    }
    const rawText = fs.readFileSync(resolved, "utf8").replace(/^\uFEFF/, "");
    const errors: ParseError[] = [];
    const parsed: unknown = parseJsonc(rawText, errors, { allowTrailingComma: true });
    if (errors.length > 0) {
      throw new ConfigValidationError(
        `Malformed configuration in ${resolved}: ${formatJsoncErrors(rawText, errors)}`,
      );
    }
    return { config: parseRawConfig(parsed, resolved), sourcePath: resolved };
  }

  const rcPath = path.join(cwd, ".mcp-doctor.json");
  if (fs.existsSync(rcPath)) {
    const rawText = fs.readFileSync(rcPath, "utf8").replace(/^\uFEFF/, "");
    const errors: ParseError[] = [];
    const parsed: unknown = parseJsonc(rawText, errors, { allowTrailingComma: true });
    if (errors.length > 0) {
      throw new ConfigValidationError(
        `Malformed configuration in ${rcPath}: ${formatJsoncErrors(rawText, errors)}`,
      );
    }
    return { config: parseRawConfig(parsed, rcPath), sourcePath: rcPath };
  }

  const pkgPath = path.join(cwd, "package.json");
  if (fs.existsSync(pkgPath)) {
    try {
      const rawText = fs.readFileSync(pkgPath, "utf8");
      const parsed: unknown = JSON.parse(rawText);
      if (
        parsed &&
        typeof parsed === "object" &&
        !Array.isArray(parsed) &&
        "mcp-doctor" in parsed
      ) {
        return {
          config: parseRawConfig(
            (parsed as Record<string, unknown>)["mcp-doctor"],
            `${pkgPath}#mcp-doctor`,
          ),
          sourcePath: pkgPath,
        };
      }
    } catch (err) {
      if (err instanceof ConfigValidationError) {
        throw err;
      }
      // Ignore unrelated malformed package.json during discovery.
    }
  }

  return { config: DEFAULT_CONFIG };
}

export function createStarterConfigText(): string {
  return (
    JSON.stringify(
      {
        $schema: "https://unpkg.com/@gogofady/mcp-doctor/schemas/mcp-doctor.config.schema.json",
        contextWindow: 200000,
        tokenizer: "heuristic",
        budgets: {
          maxTokensPerServer: 4000,
          maxTotalTokens: 15000,
          maxTokensPerTool: 1000,
          maxToolsPerServer: 25,
        },
        thresholds: {
          slowConnectMs: 3000,
          slowListMs: 2000,
          minToolDescriptionChars: 10,
          duplicateSimilarity: 0.75,
        },
        ignoredRules: [],
        ignoredServers: [],
        servers: {},
      },
      null,
      2,
    ) + "\n"
  );
}
