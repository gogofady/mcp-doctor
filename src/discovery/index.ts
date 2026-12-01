import fs from "node:fs";
import path from "node:path";
import type {
  ClientName,
  ConfigParseError,
  DiscoveredServer,
  DiscoveryResult,
  ScannedFileSummary,
} from "../types.js";
import { realPathOrSelf } from "../util/paths.js";
import { getClaudeCodeCandidates } from "./claude-code.js";
import { getClaudeDesktopCandidates, type CandidateConfigFile } from "./claude-desktop.js";
import { getCursorCandidates } from "./cursor.js";
import { parseMcpConfigFile } from "./parser.js";
import { getVscodeCandidates } from "./vscode.js";
import { getWindsurfCandidates } from "./windsurf.js";

export type ClientFilter =
  "claude-desktop" | "claude-code" | "cursor" | "vscode" | "windsurf" | "all";

export interface DiscoverOptions {
  client?: ClientFilter | undefined;
  configPaths?: string[] | undefined;
  cwd?: string | undefined;
  ignoredServers?: string[] | undefined;
}

/**
 * Discovers MCP server configurations across selected clients or explicit config files,
 * deduplicating symlinked files and safely reporting malformed configs.
 */
export function discoverConfigs(options: DiscoverOptions = {}): DiscoveryResult {
  const cwd = options.cwd ? path.resolve(options.cwd) : process.cwd();
  const clientFilter = options.client ?? "all";
  const ignoredSet = new Set(options.ignoredServers ?? []);

  const candidates: { client: ClientName; candidate: CandidateConfigFile; explicit: boolean }[] =
    [];

  if (options.configPaths && options.configPaths.length > 0) {
    for (const rawPath of options.configPaths) {
      candidates.push({
        client: "custom",
        explicit: true,
        candidate: {
          path: path.resolve(cwd, rawPath),
          allowComments: true,
          allowTrailingCommas: true,
          preferredKey: "auto",
        },
      });
    }
  } else {
    const add = (client: ClientName, list: CandidateConfigFile[]) => {
      for (const candidate of list) {
        candidates.push({ client, candidate, explicit: false });
      }
    };

    if (clientFilter === "all" || clientFilter === "claude-desktop") {
      add("claude-desktop", getClaudeDesktopCandidates());
    }
    if (clientFilter === "all" || clientFilter === "claude-code") {
      add("claude-code", getClaudeCodeCandidates(cwd));
    }
    if (clientFilter === "all" || clientFilter === "cursor") {
      add("cursor", getCursorCandidates(cwd));
    }
    if (clientFilter === "all" || clientFilter === "vscode") {
      add("vscode", getVscodeCandidates(cwd));
    }
    if (clientFilter === "all" || clientFilter === "windsurf") {
      add("windsurf", getWindsurfCandidates());
    }
  }

  const seenRealPaths = new Set<string>();
  const servers: DiscoveredServer[] = [];
  const scannedFiles: ScannedFileSummary[] = [];
  const parseErrors: ConfigParseError[] = [];

  for (const item of candidates) {
    const exists = fs.existsSync(item.candidate.path);
    if (!exists) {
      if (item.explicit) {
        parseErrors.push({
          path: item.candidate.path,
          client: item.client,
          message: `Explicit config file does not exist: ${item.candidate.path}`,
          line: 1,
          column: 1,
        });
        scannedFiles.push({
          path: item.candidate.path,
          client: item.client,
          status: "malformed",
          serverCount: 0,
        });
      }
      continue;
    }

    const stat = fs.statSync(item.candidate.path);
    if (!stat.isFile()) {
      continue;
    }

    const real = realPathOrSelf(item.candidate.path);
    if (seenRealPaths.has(real)) {
      continue;
    }
    seenRealPaths.add(real);

    const parsed = parseMcpConfigFile({
      filePath: real,
      client: item.client,
      allowComments: item.candidate.allowComments,
      allowTrailingCommas: item.candidate.allowTrailingCommas,
      preferredKey: item.candidate.preferredKey,
    });

    scannedFiles.push(parsed.summary);
    if (parsed.parseError) {
      parseErrors.push(parsed.parseError);
    }
    for (const srv of parsed.servers) {
      if (!ignoredSet.has(srv.name)) {
        servers.push(srv);
      }
    }
  }

  return { servers, scannedFiles, parseErrors };
}
