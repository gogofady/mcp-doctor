import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { SSEClientTransport, SseError } from "@modelcontextprotocol/sdk/client/sse.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import {
  StreamableHTTPClientTransport,
  StreamableHTTPError,
} from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { UnauthorizedError } from "@modelcontextprotocol/sdk/client/auth.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import type { JSONRPCMessage } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type {
  DiscoveredServer,
  McpToolInfo,
  ProbeFailureCategory,
  ServerProbeResult,
} from "../types.js";
import { killProcessTree } from "../util/process-tree.js";
import { redactText } from "../util/redact.js";
import { stripAnsiAndControls } from "../util/sanitize.js";
import { buildMinimalProbeEnv } from "./env.js";

const MAX_STDERR_BYTES = 64 * 1024;
const MAX_PAGINATION_PAGES = 50;
const MAX_STDOUT_NOISE_LINES = 20;

const LenientToolSchema = z.object({
  name: z.string(),
  title: z.string().optional(),
  description: z.string().optional(),
  inputSchema: z.unknown().optional(),
  outputSchema: z.unknown().optional(),
  annotations: z.record(z.string(), z.unknown()).optional(),
});

const LenientListToolsResultSchema = z.object({
  tools: z.array(LenientToolSchema),
  nextCursor: z.string().optional(),
});

const activeChildPids = new Set<number>();
let signalHandlersInstalled = false;

function installSignalCleanup(): void {
  if (signalHandlersInstalled) {
    return;
  }
  signalHandlersInstalled = true;
  const cleanup = () => {
    for (const pid of activeChildPids) {
      void killProcessTree(pid);
    }
    activeChildPids.clear();
  };
  process.once("SIGINT", () => {
    cleanup();
    process.exit(130);
  });
  process.once("SIGTERM", () => {
    cleanup();
    process.exit(143);
  });
}

export interface ProbeServerOptions {
  timeoutMs?: number | undefined;
  envAllowlist?: string[] | undefined;
  inheritEnv?: boolean | undefined;
  allowInsecure?: boolean | undefined;
  clientVersion?: string | undefined;
}

export function isLocalhostUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
  } catch {
    return false;
  }
}

function classifyProbeError(err: unknown, timedOut: boolean): ProbeFailureCategory {
  if (timedOut) {
    return "handshake_timeout";
  }
  if (
    err instanceof UnauthorizedError ||
    (err instanceof StreamableHTTPError && (err.code === 401 || err.code === 403)) ||
    (err instanceof SseError && (err.code === 401 || err.code === 403))
  ) {
    return "auth_required";
  }
  const msg = err instanceof Error ? err.message : String(err);
  const code = (err as { code?: unknown } | undefined)?.code;

  if (code === "ENOENT" || /\bENOENT\b|command not found|not recognized/i.test(msg)) {
    return "command_not_found";
  }
  if (code === "ECONNREFUSED" || /\bECONNREFUSED\b/i.test(msg)) {
    return "connection_refused";
  }
  if (/\b401\b|\b403\b|unauthorized|forbidden|auth/i.test(msg)) {
    return "auth_required";
  }
  if (/timed?\s*out|timeout/i.test(msg)) {
    return "handshake_timeout";
  }
  if (/protocol version|unsupported|initialize/i.test(msg)) {
    return "protocol_error";
  }
  if (/connection closed|exited|EOF/i.test(msg)) {
    return "exited_early";
  }
  if (/invalid|parse|schema/i.test(msg)) {
    return "invalid_response";
  }
  return "unknown_error";
}

function isNonProtocolStdoutError(err: Error): boolean {
  if (err instanceof SyntaxError) {
    return true;
  }
  const msg = err.message;
  return /JSON|Unexpected token|invalid_type|invalid literal/i.test(msg);
}

interface ObservedTransportState {
  protocolVersion?: string | undefined;
  nonProtocolStdoutLines: string[];
}

function wrapTransport(inner: Transport): {
  transport: Transport;
  observed: ObservedTransportState;
} {
  const observed: ObservedTransportState = {
    nonProtocolStdoutLines: [],
  };

  let clientOnMessage: ((msg: JSONRPCMessage) => void) | undefined;
  let clientOnError: ((err: Error) => void) | undefined;
  let clientOnClose: (() => void) | undefined;

  const wrapper: Transport = {
    start: async () => {
      inner.onmessage = (msg: JSONRPCMessage) => {
        if ("result" in msg && typeof msg.result === "object") {
          const resultObj = msg.result as Record<string, unknown>;
          if (typeof resultObj.protocolVersion === "string") {
            observed.protocolVersion = resultObj.protocolVersion;
          }
        }
        clientOnMessage?.(msg);
      };
      inner.onerror = (err: Error) => {
        if (
          isNonProtocolStdoutError(err) &&
          observed.nonProtocolStdoutLines.length < MAX_STDOUT_NOISE_LINES
        ) {
          observed.nonProtocolStdoutLines.push(
            stripAnsiAndControls(redactText(err.message), false),
          );
        }
        clientOnError?.(err);
      };
      inner.onclose = () => {
        clientOnClose?.();
      };
      await inner.start();
    },
    send: (msg: JSONRPCMessage, opts) => inner.send(msg, opts),
    close: () => inner.close(),
    set onmessage(fn: ((msg: JSONRPCMessage) => void) | undefined) {
      clientOnMessage = fn;
    },
    get onmessage() {
      return clientOnMessage;
    },
    set onerror(fn: ((err: Error) => void) | undefined) {
      clientOnError = fn;
    },
    get onerror() {
      return clientOnError;
    },
    set onclose(fn: (() => void) | undefined) {
      clientOnClose = fn;
    },
    get onclose() {
      return clientOnClose;
    },
    get sessionId() {
      return inner.sessionId;
    },
    setProtocolVersion: (version: string) => {
      observed.protocolVersion = version;
      inner.setProtocolVersion?.(version);
    },
  };

  return { transport: wrapper, observed };
}

async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  onTimeout: () => void,
): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      onTimeout();
      reject(new Error(`Timed out after ${timeoutMs}ms`));
    }, timeoutMs);
  });

  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}

/**
 * Probes a single configured MCP server using the official SDK client & transports.
 */
export async function probeServer(
  server: DiscoveredServer,
  options: ProbeServerOptions = {},
): Promise<ServerProbeResult> {
  installSignalCleanup();

  const timeoutMs = options.timeoutMs ?? 10000;
  const startedAt = performance.now();

  const baseResult = (): ServerProbeResult => ({
    serverId: server.id,
    serverName: server.name,
    client: server.client,
    sourceFile: server.sourceFile,
    transport: server.transport,
    status: "failed",
    tools: [],
    resourcesCount: 0,
    promptsCount: 0,
    nonProtocolStdoutLines: [],
    timings: { connectMs: 0, initializeMs: 0, listMs: 0, totalMs: 0 },
  });

  if (server.disabled) {
    return {
      ...baseResult(),
      status: "skipped",
      timings: { connectMs: 0, initializeMs: 0, listMs: 0, totalMs: 0 },
    };
  }

  let stdioTransport: StdioClientTransport | undefined;
  let innerTransport: Transport;
  let stderrBuffer = "";
  let stderrTruncated = false;

  if (server.transport === "stdio") {
    if (!server.command || server.command.trim().length === 0) {
      return {
        ...baseResult(),
        failureCategory: "command_not_found",
        errorMessage: "No command specified for stdio server.",
      };
    }

    const envResult = buildMinimalProbeEnv({
      serverEnv: server.env,
      envAllowlist: options.envAllowlist,
      inheritEnv: options.inheritEnv,
    });

    const stdioParams = {
      command: server.command,
      args: server.args ?? [],
      env: envResult.env,
      stderr: "pipe" as const,
      ...(server.cwd ? { cwd: server.cwd } : {}),
    };
    stdioTransport = new StdioClientTransport(stdioParams);

    if (stdioTransport.stderr) {
      stdioTransport.stderr.on("data", (chunk: Buffer | string) => {
        if (stderrBuffer.length >= MAX_STDERR_BYTES) {
          stderrTruncated = true;
          return;
        }
        const text = typeof chunk === "string" ? chunk : chunk.toString("utf8");
        const remaining = MAX_STDERR_BYTES - stderrBuffer.length;
        stderrBuffer += text.slice(0, remaining);
        if (text.length > remaining) {
          stderrTruncated = true;
        }
      });
    }

    innerTransport = stdioTransport;
  } else {
    if (!server.url) {
      return {
        ...baseResult(),
        failureCategory: "invalid_response",
        errorMessage: "No URL specified for remote server.",
      };
    }

    let parsedUrl: URL;
    try {
      parsedUrl = new URL(server.url);
    } catch {
      return {
        ...baseResult(),
        failureCategory: "invalid_response",
        errorMessage: `Invalid URL: ${server.url}`,
      };
    }

    if (parsedUrl.protocol === "http:" && !isLocalhostUrl(server.url) && !options.allowInsecure) {
      return {
        ...baseResult(),
        failureCategory: "insecure_url",
        errorMessage: `Refusing plaintext HTTP remote server (${server.url}) without --allow-insecure.`,
      };
    }

    const requestInit: RequestInit | undefined = server.headers
      ? { headers: server.headers }
      : undefined;

    if (server.transport === "sse") {
      // eslint-disable-next-line @typescript-eslint/no-deprecated -- legacy SSE transport intentionally supported for compatibility
      innerTransport = new SSEClientTransport(parsedUrl, {
        ...(requestInit ? { requestInit } : {}),
      });
    } else {
      innerTransport = new StreamableHTTPClientTransport(parsedUrl, {
        ...(requestInit ? { requestInit } : {}),
      });
    }
  }

  const { transport, observed } = wrapTransport(innerTransport);
  const client = new Client(
    { name: "mcp-doctor", version: options.clientVersion ?? "0.1.1" },
    { capabilities: {} },
  );

  let timedOut = false;
  let capturedPid: number | null = null;
  let connectMs = 0;
  let initializeMs = 0;
  let listMs = 0;

  try {
    const connectStart = performance.now();
    await withTimeout(client.connect(transport, { timeout: timeoutMs }), timeoutMs, () => {
      timedOut = true;
    });
    const afterConnect = performance.now();
    // StdioClientTransport spawns synchronously inside start(), while connect() includes initialize.
    connectMs = Math.max(0, Math.round(afterConnect - connectStart));
    initializeMs = connectMs;

    if (stdioTransport?.pid) {
      capturedPid = stdioTransport.pid;
      activeChildPids.add(capturedPid);
    }

    const capabilities = (client.getServerCapabilities() ?? {}) as Record<string, unknown>;
    const serverVersion = client.getServerVersion();
    const instructions = client.getInstructions();

    const listStart = performance.now();
    const tools: McpToolInfo[] = [];
    let paginationWarning: string | undefined;

    if (capabilities.tools) {
      const seenCursors = new Set<string>();
      let cursor: string | undefined;
      for (let page = 0; page < MAX_PAGINATION_PAGES; page++) {
        const res = (await withTimeout(
          client.request(
            {
              method: "tools/list",
              params: cursor ? { cursor } : undefined,
            },
            LenientListToolsResultSchema as unknown as Parameters<typeof client.request>[1],
            { timeout: timeoutMs },
          ),
          timeoutMs,
          () => {
            timedOut = true;
          },
        )) as z.infer<typeof LenientListToolsResultSchema>;
        for (const t of res.tools) {
          tools.push({
            name: t.name,
            title: t.title,
            description: t.description,
            inputSchema: t.inputSchema as Record<string, unknown> | undefined,
            outputSchema: t.outputSchema as Record<string, unknown> | undefined,
            annotations: t.annotations,
          });
        }
        if (!res.nextCursor) {
          break;
        }
        if (seenCursors.has(res.nextCursor)) {
          paginationWarning = `tools/list pagination cursor repeated (${res.nextCursor}); aborted.`;
          break;
        }
        seenCursors.add(res.nextCursor);
        cursor = res.nextCursor;
        if (page === MAX_PAGINATION_PAGES - 1) {
          paginationWarning = `tools/list exceeded max page cap (${MAX_PAGINATION_PAGES}); aborted.`;
        }
      }
    }

    let resourcesCount = 0;
    if (capabilities.resources) {
      const seenCursors = new Set<string>();
      let cursor: string | undefined;
      for (let page = 0; page < MAX_PAGINATION_PAGES; page++) {
        const res = await withTimeout(
          client.listResources(cursor ? { cursor } : undefined, { timeout: timeoutMs }),
          timeoutMs,
          () => {
            timedOut = true;
          },
        );
        resourcesCount += res.resources.length;
        if (!res.nextCursor || seenCursors.has(res.nextCursor)) {
          break;
        }
        seenCursors.add(res.nextCursor);
        cursor = res.nextCursor;
      }
    }

    let promptsCount = 0;
    if (capabilities.prompts) {
      const seenCursors = new Set<string>();
      let cursor: string | undefined;
      for (let page = 0; page < MAX_PAGINATION_PAGES; page++) {
        const res = await withTimeout(
          client.listPrompts(cursor ? { cursor } : undefined, { timeout: timeoutMs }),
          timeoutMs,
          () => {
            timedOut = true;
          },
        );
        promptsCount += res.prompts.length;
        if (!res.nextCursor || seenCursors.has(res.nextCursor)) {
          break;
        }
        seenCursors.add(res.nextCursor);
        cursor = res.nextCursor;
      }
    }

    listMs = Math.max(0, Math.round(performance.now() - listStart));
    const totalMs = Math.max(0, Math.round(performance.now() - startedAt));

    const cleanStderr = formatStderrSnippet(stderrBuffer, stderrTruncated);

    return {
      serverId: server.id,
      serverName: server.name,
      client: server.client,
      sourceFile: server.sourceFile,
      transport: server.transport,
      status: "ok",
      protocolVersion: observed.protocolVersion,
      serverInfo: serverVersion
        ? { name: serverVersion.name, version: serverVersion.version }
        : undefined,
      capabilities,
      instructions,
      tools,
      resourcesCount,
      promptsCount,
      nonProtocolStdoutLines: observed.nonProtocolStdoutLines,
      stderrSnippet: cleanStderr,
      paginationWarning,
      timings: { connectMs, initializeMs, listMs, totalMs },
    };
  } catch (err) {
    if (stdioTransport?.pid) {
      capturedPid = stdioTransport.pid;
    }
    const category = classifyProbeError(err, timedOut);
    const totalMs = Math.max(0, Math.round(performance.now() - startedAt));
    const rawMsg = err instanceof Error ? err.message : String(err);
    const cleanMsg = stripAnsiAndControls(redactText(rawMsg), false);
    const cleanStderr = formatStderrSnippet(stderrBuffer, stderrTruncated);

    return {
      serverId: server.id,
      serverName: server.name,
      client: server.client,
      sourceFile: server.sourceFile,
      transport: server.transport,
      status: category === "auth_required" ? "auth_required" : "failed",
      failureCategory: category,
      errorMessage: cleanMsg,
      protocolVersion: observed.protocolVersion,
      tools: [],
      resourcesCount: 0,
      promptsCount: 0,
      nonProtocolStdoutLines: observed.nonProtocolStdoutLines,
      stderrSnippet: cleanStderr,
      timings: { connectMs, initializeMs, listMs, totalMs },
    };
  } finally {
    const pid = capturedPid ?? stdioTransport?.pid ?? null;
    let closeTimer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        client.close(),
        new Promise<void>((resolve) => {
          closeTimer = setTimeout(resolve, 1000);
        }),
      ]);
    } catch {
      // Ignore close error during cleanup.
    } finally {
      if (closeTimer) {
        clearTimeout(closeTimer);
      }
    }
    if (pid) {
      await killProcessTree(pid);
      activeChildPids.delete(pid);
    }
  }
}

function formatStderrSnippet(raw: string, truncated: boolean): string | undefined {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return undefined;
  }
  const safe = stripAnsiAndControls(redactText(trimmed), true).slice(0, 2000);
  return truncated ? `${safe}\n... (stderr truncated)` : safe;
}
