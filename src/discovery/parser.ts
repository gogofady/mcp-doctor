import fs from "node:fs";
import { parse as parseJsonc, printParseErrorCode, type ParseError } from "jsonc-parser";
import type {
  ClientName,
  ConfigParseError,
  DiscoveredServer,
  ScannedFileSummary,
  TransportKind,
} from "../types.js";

export interface ParseConfigFileOptions {
  filePath: string;
  client: ClientName;
  allowComments?: boolean;
  allowTrailingCommas?: boolean;
  preferredKey?: "mcpServers" | "servers" | "auto";
}

export interface ParsedConfigFileResult {
  summary: ScannedFileSummary;
  servers: DiscoveredServer[];
  parseError?: ConfigParseError | undefined;
}

function offsetToLineColumn(text: string, offset: number): { line: number; column: number } {
  const safeOffset = Math.max(0, Math.min(offset, text.length));
  const prefix = text.slice(0, safeOffset);
  const lines = prefix.split(/\r?\n/);
  return {
    line: lines.length,
    column: (lines[lines.length - 1]?.length ?? 0) + 1,
  };
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return typeof val === "object" && val !== null && !Array.isArray(val);
}

function toStringRecord(val: unknown): Record<string, string> | undefined {
  if (!isPlainObject(val)) {
    return undefined;
  }
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(val)) {
    if (typeof v === "string") {
      out[k] = v;
    } else if (typeof v === "number" || typeof v === "boolean") {
      out[k] = String(v);
    }
  }
  return out;
}

function inferTransport(entry: Record<string, unknown>, url: string | undefined): TransportKind {
  const rawType = typeof entry.type === "string" ? entry.type.toLowerCase() : undefined;
  const rawTransport =
    typeof entry.transport === "string" ? entry.transport.toLowerCase() : undefined;
  const declared = rawType ?? rawTransport;

  if (declared === "sse") {
    return "sse";
  }
  if (declared === "http" || declared === "streamable-http" || declared === "streamablehttp") {
    return "http";
  }
  if (declared === "stdio") {
    return "stdio";
  }
  if (url) {
    return /\/sse(?:$|\?)/i.test(url) ? "sse" : "http";
  }
  return "stdio";
}

function extractServersFromMap(
  mapObj: Record<string, unknown>,
  filePath: string,
  client: ClientName,
  jsonPathPrefix: string,
): DiscoveredServer[] {
  const servers: DiscoveredServer[] = [];

  for (const [name, rawVal] of Object.entries(mapObj)) {
    if (!isPlainObject(rawVal)) {
      continue;
    }
    const url =
      typeof rawVal.url === "string"
        ? rawVal.url
        : typeof rawVal.serverUrl === "string"
          ? rawVal.serverUrl
          : undefined;
    const command = typeof rawVal.command === "string" ? rawVal.command : undefined;
    const args = Array.isArray(rawVal.args)
      ? rawVal.args.filter((a): a is string => typeof a === "string")
      : undefined;
    const env = toStringRecord(rawVal.env);
    const headers = toStringRecord(rawVal.headers);
    const cwd = typeof rawVal.cwd === "string" ? rawVal.cwd : undefined;
    const disabled = typeof rawVal.disabled === "boolean" ? rawVal.disabled : undefined;
    const rawType =
      typeof rawVal.type === "string"
        ? rawVal.type
        : typeof rawVal.transport === "string"
          ? rawVal.transport
          : undefined;

    const transport = inferTransport(rawVal, url);
    const jsonPath = `${jsonPathPrefix}.${name}`;

    servers.push({
      id: `${client}:${filePath}:${jsonPath}`,
      name,
      client,
      sourceFile: filePath,
      jsonPath,
      transport,
      command,
      args,
      env,
      cwd,
      url,
      headers,
      disabled,
      rawType,
      rawEntry: rawVal,
    });
  }

  return servers;
}

/**
 * Parses an MCP configuration file safely, supporting JSONC where allowed and returning structured line/column errors.
 */
export function parseMcpConfigFile(options: ParseConfigFileOptions): ParsedConfigFileResult {
  const {
    filePath,
    client,
    allowComments = true,
    allowTrailingCommas = true,
    preferredKey = "auto",
  } = options;

  let rawText: string;
  try {
    rawText = fs.readFileSync(filePath, "utf8").replace(/^\uFEFF/, "");
  } catch (err) {
    return {
      summary: { path: filePath, client, status: "malformed", serverCount: 0 },
      servers: [],
      parseError: {
        path: filePath,
        client,
        message: err instanceof Error ? err.message : String(err),
        line: 1,
        column: 1,
      },
    };
  }

  if (rawText.trim().length === 0) {
    return {
      summary: { path: filePath, client, status: "empty", serverCount: 0 },
      servers: [],
    };
  }

  const parseErrors: ParseError[] = [];
  const parsed: unknown = parseJsonc(rawText, parseErrors, {
    disallowComments: !allowComments,
    allowTrailingComma: allowTrailingCommas,
  });

  if (parseErrors.length > 0 || !isPlainObject(parsed)) {
    const first = parseErrors[0];
    const loc = first ? offsetToLineColumn(rawText, first.offset) : { line: 1, column: 1 };
    const message = first
      ? `JSON syntax error (${printParseErrorCode(first.error)})`
      : "Configuration root must be a JSON object";
    return {
      summary: { path: filePath, client, status: "malformed", serverCount: 0 },
      servers: [],
      parseError: {
        path: filePath,
        client,
        message,
        line: loc.line,
        column: loc.column,
      },
    };
  }

  const servers: DiscoveredServer[] = [];

  if (preferredKey === "servers") {
    if (isPlainObject(parsed.servers)) {
      servers.push(...extractServersFromMap(parsed.servers, filePath, client, "servers"));
    }
  } else if (preferredKey === "mcpServers") {
    if (isPlainObject(parsed.mcpServers)) {
      servers.push(...extractServersFromMap(parsed.mcpServers, filePath, client, "mcpServers"));
    }
  } else {
    if (isPlainObject(parsed.mcpServers)) {
      servers.push(...extractServersFromMap(parsed.mcpServers, filePath, client, "mcpServers"));
    }
    if (isPlainObject(parsed.servers)) {
      servers.push(...extractServersFromMap(parsed.servers, filePath, client, "servers"));
    }
  }

  // Claude Code ~/.claude.json also stores per-project MCP configs under `projects.<dir>.mcpServers`.
  if (isPlainObject(parsed.projects)) {
    for (const [projectPath, projectObj] of Object.entries(parsed.projects)) {
      if (isPlainObject(projectObj) && isPlainObject(projectObj.mcpServers)) {
        servers.push(
          ...extractServersFromMap(
            projectObj.mcpServers,
            filePath,
            client,
            `projects[${JSON.stringify(projectPath)}].mcpServers`,
          ),
        );
      }
    }
  }

  return {
    summary: {
      path: filePath,
      client,
      status: servers.length > 0 ? "ok" : "empty",
      serverCount: servers.length,
    },
    servers,
  };
}
