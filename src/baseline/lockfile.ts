import fs from "node:fs";
import path from "node:path";
import type { McpToolInfo } from "../types.js";
import { canonicalizeJson, hashToolDefinition } from "./hash.js";

export interface BaselineToolEntry {
  hash: string;
  description: string;
  schemaHash: string;
}

export interface BaselineServerEntry {
  tools: Record<string, BaselineToolEntry>;
}

export interface BaselineLockfile {
  schemaVersion: "1.0.0";
  generatedAt: string;
  servers: Record<string, BaselineServerEntry>;
}

export interface BaselineDiffItem {
  serverName: string;
  toolName: string;
  change: "added" | "removed" | "modified";
  previousHash?: string | undefined;
  currentHash?: string | undefined;
  previousDescription?: string | undefined;
  currentDescription?: string | undefined;
  schemaChanged?: boolean | undefined;
}

export const DEFAULT_LOCKFILE_NAME = ".mcp-doctor.lock.json";

function hashSchema(schema: Record<string, unknown> | undefined): string {
  return hashToolDefinition({ name: "", description: "", inputSchema: schema ?? {} });
}

/**
 * Builds a deterministic, sorted baseline lockfile from probed tool lists.
 */
export function buildLockfile(
  serverTools: { serverName: string; tools: McpToolInfo[] }[],
  generatedAt = new Date().toISOString(),
): BaselineLockfile {
  const sortedServers = [...serverTools].sort((a, b) => a.serverName.localeCompare(b.serverName));
  const servers: Record<string, BaselineServerEntry> = {};

  for (const srv of sortedServers) {
    const sortedTools = [...srv.tools].sort((a, b) => a.name.localeCompare(b.name));
    const toolMap: Record<string, BaselineToolEntry> = {};
    for (const tool of sortedTools) {
      toolMap[tool.name] = {
        hash: hashToolDefinition(tool),
        description: tool.description ?? "",
        schemaHash: hashSchema(tool.inputSchema),
      };
    }
    servers[srv.serverName] = { tools: toolMap };
  }

  return {
    schemaVersion: "1.0.0",
    generatedAt,
    servers,
  };
}

export function serializeLockfile(lockfile: BaselineLockfile): string {
  // Re-sort server and tool keys so serialized file is always diff-friendly.
  const orderedServers: Record<string, BaselineServerEntry> = {};
  for (const serverName of Object.keys(lockfile.servers).sort()) {
    const entry = lockfile.servers[serverName];
    if (!entry) continue;
    const orderedTools: Record<string, BaselineToolEntry> = {};
    for (const toolName of Object.keys(entry.tools).sort()) {
      const toolEntry = entry.tools[toolName];
      if (toolEntry) {
        orderedTools[toolName] = toolEntry;
      }
    }
    orderedServers[serverName] = { tools: orderedTools };
  }

  const normalized: BaselineLockfile = {
    schemaVersion: "1.0.0",
    generatedAt: lockfile.generatedAt,
    servers: orderedServers,
  };
  return JSON.stringify(normalized, null, 2) + "\n";
}

export function writeLockfile(lockfilePath: string, lockfile: BaselineLockfile): string {
  const resolved = path.resolve(lockfilePath);
  fs.writeFileSync(resolved, serializeLockfile(lockfile), "utf8");
  return resolved;
}

export function readLockfile(lockfilePath: string): BaselineLockfile | undefined {
  const resolved = path.resolve(lockfilePath);
  if (!fs.existsSync(resolved)) {
    return undefined;
  }
  const raw = fs.readFileSync(resolved, "utf8").replace(/^\uFEFF/, "");
  const parsed = JSON.parse(raw) as unknown;
  if (
    !parsed ||
    typeof parsed !== "object" ||
    !("servers" in parsed) ||
    typeof (parsed as { servers?: unknown }).servers !== "object" ||
    (parsed as { servers?: unknown }).servers === null
  ) {
    throw new Error(`Invalid lockfile format in ${resolved}`);
  }
  return parsed as BaselineLockfile;
}

/**
 * Compares live/snapshot server tool definitions against a saved baseline lockfile.
 */
export function diffBaseline(
  baseline: BaselineLockfile,
  currentServers: { serverName: string; tools: McpToolInfo[] }[],
): BaselineDiffItem[] {
  const diffs: BaselineDiffItem[] = [];

  for (const srv of currentServers) {
    const expected = baseline.servers[srv.serverName];
    if (!expected) {
      continue;
    }

    const currentMap = new Map<string, McpToolInfo>();
    for (const tool of srv.tools) {
      currentMap.set(tool.name, tool);
    }

    for (const [toolName, prev] of Object.entries(expected.tools)) {
      const curr = currentMap.get(toolName);
      if (!curr) {
        diffs.push({
          serverName: srv.serverName,
          toolName,
          change: "removed",
          previousHash: prev.hash,
          previousDescription: prev.description,
        });
        continue;
      }

      const currHash = hashToolDefinition(curr);
      if (currHash !== prev.hash) {
        const currSchemaHash = hashSchema(curr.inputSchema);
        diffs.push({
          serverName: srv.serverName,
          toolName,
          change: "modified",
          previousHash: prev.hash,
          currentHash: currHash,
          previousDescription: prev.description,
          currentDescription: curr.description ?? "",
          schemaChanged:
            currSchemaHash !== prev.schemaHash ||
            canonicalizeJson(curr.description ?? "") !== canonicalizeJson(prev.description),
        });
      }
    }

    for (const tool of srv.tools) {
      if (!(tool.name in expected.tools)) {
        diffs.push({
          serverName: srv.serverName,
          toolName: tool.name,
          change: "added",
          currentHash: hashToolDefinition(tool),
          currentDescription: tool.description ?? "",
        });
      }
    }
  }

  return diffs;
}
