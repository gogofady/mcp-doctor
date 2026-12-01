import crypto from "node:crypto";
import type { McpToolInfo } from "../types.js";

/**
 * Produces deterministic canonical JSON with lexicographically sorted object keys.
 */
export function canonicalizeJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    const items = value.map((item) => (item === undefined ? "null" : canonicalizeJson(item)));
    return `[${items.join(",")}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  const pairs: string[] = [];
  for (const key of keys) {
    const val = obj[key];
    if (val === undefined) {
      continue;
    }
    pairs.push(`${JSON.stringify(key)}:${canonicalizeJson(val)}`);
  }
  return `{${pairs.join(",")}}`;
}

/**
 * Computes a deterministic SHA-256 hash over a tool's name, description, and inputSchema.
 */
export function hashToolDefinition(tool: McpToolInfo): string {
  const canonical = canonicalizeJson({
    name: tool.name,
    description: tool.description ?? "",
    inputSchema: tool.inputSchema ?? {},
  });
  return crypto.createHash("sha256").update(canonical, "utf8").digest("hex");
}
