import fs from "node:fs";
import path from "node:path";
import readline from "node:readline/promises";
import { Command, InvalidArgumentError } from "commander";
import { getAllRuleMetadata, getRuleById } from "../analyzers/registry.js";
import { buildLockfile, DEFAULT_LOCKFILE_NAME, writeLockfile } from "../baseline/lockfile.js";
import { ConfigValidationError, createStarterConfigText } from "../config/loader.js";
import { discoverConfigs, type ClientFilter } from "../discovery/index.js";
import { PACKAGE_VERSION, runDoctor } from "../engine.js";
import { formatReport } from "../report/index.js";
import {
  SEVERITY_ORDER,
  type DiscoveredServer,
  type OutputFormat,
  type Severity,
  type TokenizerMode,
} from "../types.js";
import { redactArgs } from "../util/redact.js";
import { sanitizeTerminalText } from "../util/sanitize.js";

const VALID_CLIENTS = new Set<ClientFilter>([
  "claude-desktop",
  "claude-code",
  "cursor",
  "vscode",
  "windsurf",
  "all",
]);

const VALID_FORMATS = new Set<OutputFormat>(["terminal", "json", "sarif", "html", "markdown"]);

function collectList(val: string, prev: string[]): string[] {
  return [...prev, val];
}

function parseClient(val: string): ClientFilter {
  if (!VALID_CLIENTS.has(val as ClientFilter)) {
    throw new InvalidArgumentError(
      `Invalid --client "${val}". Expected one of: ${[...VALID_CLIENTS].join(", ")}`,
    );
  }
  return val as ClientFilter;
}

function parseFormat(val: string): OutputFormat {
  if (!VALID_FORMATS.has(val as OutputFormat)) {
    throw new InvalidArgumentError(
      `Invalid --format "${val}". Expected one of: ${[...VALID_FORMATS].join(", ")}`,
    );
  }
  return val as OutputFormat;
}

function parseSeverity(val: string): Severity {
  if (!SEVERITY_ORDER.includes(val as Severity)) {
    throw new InvalidArgumentError(
      `Invalid --fail-on "${val}". Expected one of: ${SEVERITY_ORDER.join(", ")}`,
    );
  }
  return val as Severity;
}

function parseTokenizer(val: string): TokenizerMode {
  if (val !== "heuristic" && val !== "tiktoken") {
    throw new InvalidArgumentError(`Invalid --tokenizer "${val}". Expected heuristic or tiktoken`);
  }
  return val;
}

function parsePositiveInt(val: string): number {
  const num = Number.parseInt(val, 10);
  if (!Number.isFinite(num) || num <= 0) {
    throw new InvalidArgumentError(`Expected positive integer, got "${val}"`);
  }
  return num;
}

/**
 * Splits a command string into argv tokens respecting single and double quotes.
 */
export function splitCommandLine(input: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let quote: '"' | "'" | null = null;

  for (const ch of input) {
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (current.length > 0) {
        tokens.push(current);
        current = "";
      }
    } else {
      current += ch;
    }
  }
  if (current.length > 0) {
    tokens.push(current);
  }
  return tokens;
}

export interface CliIo {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  isInteractiveTTY?: boolean | undefined;
  confirm?: ((promptText: string) => Promise<boolean>) | undefined;
}

async function defaultConfirm(promptText: string): Promise<boolean> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
  try {
    const answer = await rl.question(`${promptText} [y/N] `);
    return /^y(?:es)?$/i.test(answer.trim());
  } finally {
    rl.close();
  }
}

async function confirmLiveExecution(
  servers: DiscoveredServer[],
  yesFlag: boolean,
  io: CliIo,
): Promise<boolean> {
  const active = servers.filter((s) => !s.disabled);
  if (active.length === 0) {
    return true;
  }

  io.stderr("The following MCP servers will be probed:");
  for (const s of active) {
    const target =
      s.transport === "stdio"
        ? `${s.command ?? ""} ${(redactArgs(s.args) ?? []).join(" ")}`.trim()
        : (s.url ?? "");
    io.stderr(
      `  - ${sanitizeTerminalText(s.name, 40)} (${s.transport}): ${sanitizeTerminalText(target, 120)}`,
    );
  }

  if (yesFlag) {
    return true;
  }

  const interactive = io.isInteractiveTTY ?? (process.stdin.isTTY && process.stderr.isTTY);
  if (!interactive) {
    io.stderr("Error: Refusing to execute server commands in non-interactive mode without --yes.");
    return false;
  }

  const confirmFn = io.confirm ?? defaultConfirm;
  const ok = await confirmFn("Proceed with live probing?");
  if (!ok) {
    io.stderr("Probe aborted by user.");
    return false;
  }
  return true;
}

interface GlobalCliOpts {
  client: ClientFilter;
  config: string[];
  doctorConfig?: string | undefined;
  format: OutputFormat;
  output?: string | undefined;
  failOn: Severity;
  ignore: string[];
  color?: boolean | undefined;
  quiet?: boolean | undefined;
  verbose?: boolean | undefined;
  tokenizer?: TokenizerMode | undefined;
  contextWindow?: number | undefined;
  lockfile?: string | undefined;
}

interface ProbeCliOpts {
  timeout: number;
  yes?: boolean | undefined;
  only?: string | undefined;
  envAllowlist?: string | undefined;
  inheritEnv?: boolean | undefined;
  allowInsecure?: boolean | undefined;
}

function writeReportOutput(rendered: string, outputPath: string | undefined, io: CliIo): void {
  if (outputPath) {
    const resolved = path.resolve(outputPath);
    fs.mkdirSync(path.dirname(resolved), { recursive: true });
    fs.writeFileSync(resolved, rendered, "utf8");
    io.stderr(`Report written to ${resolved}`);
  } else {
    io.stdout(rendered);
  }
}

function resolveColorOption(opts: GlobalCliOpts): boolean | undefined {
  if (opts.color === false || process.env.NO_COLOR !== undefined) {
    return false;
  }
  return undefined;
}

/**
 * Runs the mcp-doctor CLI and returns a deterministic numeric exit code (0, 1, 2, or 3).
 */
export async function runCli(
  argv: string[],
  rawIo: CliIo = {
    stdout: (s) => process.stdout.write(s),
    stderr: (s) => process.stderr.write(s),
  },
): Promise<number> {
  const io: CliIo = {
    ...rawIo,
    stderr: (s) => {
      rawIo.stderr(s.endsWith("\n") ? s : `${s}\n`);
    },
  };
  let exitCode = 0;

  const program = new Command();
  program
    .name("mcp-doctor")
    .description("Health, security, and context-cost checker for MCP servers")
    .version(PACKAGE_VERSION)
    .option(
      "--client <name>",
      "Target MCP client (claude-desktop|claude-code|cursor|vscode|windsurf|all)",
      parseClient,
      "all",
    )
    .option("--config <path>", "Scan an explicit MCP config file (repeatable)", collectList, [])
    .option("--doctor-config <path>", "Explicit .mcp-doctor.json config path")
    .option(
      "--format <fmt>",
      "Output format (terminal|json|sarif|html|markdown)",
      parseFormat,
      "terminal",
    )
    .option("--output <file>", "Write report to file")
    .option(
      "--fail-on <severity>",
      "Exit with code 1 when findings reach severity (info|low|medium|high|critical)",
      parseSeverity,
      "high",
    )
    .option("--ignore <ruleId>", "Ignore rule ID (repeatable)", collectList, [])
    .option("--no-color", "Disable terminal colors")
    .option("--quiet", "Minimal output")
    .option("--verbose", "Show evidence and remediation details")
    .option("--tokenizer <mode>", "Token estimator mode (heuristic|tiktoken)", parseTokenizer)
    .option(
      "--context-window <tokens>",
      "Context window size for percentage calculation",
      parsePositiveInt,
    )
    .option("--lockfile <path>", "Path to baseline lockfile", DEFAULT_LOCKFILE_NAME)
    .showHelpAfterError();

  program.configureOutput({
    writeOut: (str) => {
      io.stdout(str);
    },
    writeErr: (str) => {
      io.stderr(str);
    },
  });
  program.exitOverride();

  const runScanAction = async (cmdOpts: { fromSnapshot?: string | undefined }) => {
    const g = program.opts<GlobalCliOpts>();
    const res = await runDoctor({
      mode: cmdOpts.fromSnapshot ? "snapshot" : "scan",
      configPath: g.doctorConfig,
      client: g.client,
      mcpConfigPaths: g.config.length > 0 ? g.config : undefined,
      failOn: g.failOn,
      ignoredRules: g.ignore,
      tokenizer: g.tokenizer,
      contextWindow: g.contextWindow,
      lockfilePath: g.lockfile,
      snapshotPath: cmdOpts.fromSnapshot,
    });
    for (const w of res.warnings) {
      io.stderr(`Warning: ${w}`);
    }
    if (res.nothingFound) {
      io.stderr("No MCP configurations or servers found to scan.");
      exitCode = 3;
      return;
    }
    const rendered = formatReport(res.report, g.format, {
      color: resolveColorOption(g),
      quiet: g.quiet,
      verbose: g.verbose,
    });
    writeReportOutput(rendered, g.output, io);
    exitCode = res.report.summary.failed ? 1 : 0;
  };

  program
    .command("scan", { isDefault: true })
    .description("Discover MCP configs and analyze statically (zero code execution)")
    .option("--from-snapshot <file>", "Analyze a saved `probe --format json` snapshot offline")
    .action(runScanAction);

  program
    .command("probe")
    .description(
      "Start/connect to configured MCP servers (opt-in) and check live health & context cost",
    )
    .option("--timeout <ms>", "Per-server timeout in milliseconds", parsePositiveInt, 10000)
    .option("--yes", "Skip interactive confirmation prompt")
    .option("--only <serverName>", "Probe only the named server")
    .option("--env-allowlist <vars>", "Comma-separated parent env vars to forward to stdio servers")
    .option("--inherit-env", "Inherit full parent environment (unsafe; prints warning)")
    .option("--allow-insecure", "Allow plaintext http:// remote servers on non-localhost hosts")
    .action(async (pOpts: ProbeCliOpts) => {
      const g = program.opts<GlobalCliOpts>();
      const preDiscovery = discoverConfigs({
        client: g.client,
        configPaths: g.config.length > 0 ? g.config : undefined,
      });
      const selected = pOpts.only
        ? preDiscovery.servers.filter((s) => s.name === pOpts.only)
        : preDiscovery.servers;

      if (
        selected.length === 0 &&
        preDiscovery.parseErrors.length === 0 &&
        preDiscovery.scannedFiles.length === 0
      ) {
        io.stderr("No MCP configurations or servers found to probe.");
        exitCode = 3;
        return;
      }

      if (pOpts.inheritEnv) {
        io.stderr(
          "Warning: --inherit-env exposes your entire parent process environment to probed stdio servers.",
        );
      }

      if (selected.length > 0) {
        const confirmed = await confirmLiveExecution(selected, Boolean(pOpts.yes), io);
        if (!confirmed) {
          exitCode = 2;
          return;
        }
      }

      const envAllowlist = pOpts.envAllowlist
        ? pOpts.envAllowlist
            .split(",")
            .map((v) => v.trim())
            .filter(Boolean)
        : undefined;

      const res = await runDoctor({
        mode: "probe",
        configPath: g.doctorConfig,
        client: g.client,
        mcpConfigPaths: g.config.length > 0 ? g.config : undefined,
        onlyServer: pOpts.only,
        failOn: g.failOn,
        ignoredRules: g.ignore,
        tokenizer: g.tokenizer,
        contextWindow: g.contextWindow,
        lockfilePath: g.lockfile,
        runLiveProbe: true,
        probeOptions: {
          timeoutMs: pOpts.timeout,
          envAllowlist,
          inheritEnv: pOpts.inheritEnv,
          allowInsecure: pOpts.allowInsecure,
        },
      });
      for (const w of res.warnings) {
        io.stderr(`Warning: ${w}`);
      }
      const rendered = formatReport(res.report, g.format, {
        color: resolveColorOption(g),
        quiet: g.quiet,
        verbose: g.verbose,
      });
      writeReportOutput(rendered, g.output, io);
      exitCode = res.report.summary.failed ? 1 : 0;
    });

  program
    .command("lint <target>")
    .description("Lint a single MCP server by config entry name, launch command, or URL")
    .option("--probe", "Also connect live to the target server")
    .option("--timeout <ms>", "Probe timeout in milliseconds", parsePositiveInt, 10000)
    .option("--yes", "Skip interactive confirmation when --probe is used")
    .option("--env-allowlist <vars>", "Comma-separated parent env vars to forward")
    .option("--inherit-env", "Inherit full parent environment when probing")
    .option("--allow-insecure", "Allow plaintext http:// remote URLs when probing")
    .action(async (target: string, lOpts: ProbeCliOpts & { probe?: boolean | undefined }) => {
      const g = program.opts<GlobalCliOpts>();
      let matchedServer: DiscoveredServer | undefined;

      if (/^https?:\/\//i.test(target)) {
        matchedServer = {
          id: `custom:<cli>:${target}`,
          name: target,
          client: "custom",
          sourceFile: "<cli-target>",
          jsonPath: "target",
          transport: /\/sse(?:$|\?)/i.test(target) ? "sse" : "http",
          url: target,
          rawEntry: { url: target },
        };
      } else {
        const discovered = discoverConfigs({
          client: g.client,
          configPaths: g.config.length > 0 ? g.config : undefined,
        });
        const byName = discovered.servers.find((s) => s.name === target);
        if (byName) {
          matchedServer = byName;
        } else {
          const parts = splitCommandLine(target);
          const cmd = parts[0];
          if (!cmd) {
            io.stderr(`Invalid lint target: "${target}"`);
            exitCode = 2;
            return;
          }
          matchedServer = {
            id: `custom:<cli>:${cmd}`,
            name: cmd,
            client: "custom",
            sourceFile: "<cli-target>",
            jsonPath: "target",
            transport: "stdio",
            command: cmd,
            args: parts.slice(1),
            rawEntry: { command: cmd, args: parts.slice(1) },
          };
        }
      }

      if (lOpts.probe) {
        if (lOpts.inheritEnv) {
          io.stderr(
            "Warning: --inherit-env exposes your entire parent process environment to probed stdio servers.",
          );
        }
        const confirmed = await confirmLiveExecution([matchedServer], Boolean(lOpts.yes), io);
        if (!confirmed) {
          exitCode = 2;
          return;
        }
      }

      const envAllowlist = lOpts.envAllowlist
        ? lOpts.envAllowlist
            .split(",")
            .map((v) => v.trim())
            .filter(Boolean)
        : undefined;

      const res = await runDoctor({
        mode: "lint",
        configPath: g.doctorConfig,
        failOn: g.failOn,
        ignoredRules: g.ignore,
        tokenizer: g.tokenizer,
        contextWindow: g.contextWindow,
        lockfilePath: g.lockfile,
        runLiveProbe: Boolean(lOpts.probe),
        probeOptions: {
          timeoutMs: lOpts.timeout,
          envAllowlist,
          inheritEnv: lOpts.inheritEnv,
          allowInsecure: lOpts.allowInsecure,
        },
        customDiscovery: {
          scannedFiles: [
            {
              path: matchedServer.sourceFile,
              client: matchedServer.client,
              status: "ok",
              serverCount: 1,
            },
          ],
          parseErrors: [],
          servers: [matchedServer],
        },
      });
      for (const w of res.warnings) {
        io.stderr(`Warning: ${w}`);
      }
      const rendered = formatReport(res.report, g.format, {
        color: resolveColorOption(g),
        quiet: g.quiet,
        verbose: g.verbose,
      });
      writeReportOutput(rendered, g.output, io);
      exitCode = res.report.summary.failed ? 1 : 0;
    });

  program
    .command("baseline")
    .description("Create or update .mcp-doctor.lock.json for rug-pull detection")
    .option("--from-snapshot <file>", "Build baseline from a saved `probe --format json` snapshot")
    .option("--timeout <ms>", "Probe timeout in milliseconds", parsePositiveInt, 10000)
    .option("--yes", "Skip interactive confirmation prompt")
    .option("--only <serverName>", "Baseline only the named server")
    .option("--env-allowlist <vars>", "Comma-separated parent env vars to forward")
    .option("--inherit-env", "Inherit full parent environment")
    .option("--allow-insecure", "Allow plaintext http:// remote URLs")
    .action(async (bOpts: ProbeCliOpts & { fromSnapshot?: string | undefined }) => {
      const g = program.opts<GlobalCliOpts>();
      if (!bOpts.fromSnapshot) {
        const preDiscovery = discoverConfigs({
          client: g.client,
          configPaths: g.config.length > 0 ? g.config : undefined,
        });
        const selected = bOpts.only
          ? preDiscovery.servers.filter((s) => s.name === bOpts.only)
          : preDiscovery.servers;
        if (selected.length === 0) {
          io.stderr("No MCP servers found to baseline.");
          exitCode = 3;
          return;
        }
        const confirmed = await confirmLiveExecution(selected, Boolean(bOpts.yes), io);
        if (!confirmed) {
          exitCode = 2;
          return;
        }
      }

      const envAllowlist = bOpts.envAllowlist
        ? bOpts.envAllowlist
            .split(",")
            .map((v) => v.trim())
            .filter(Boolean)
        : undefined;

      const res = await runDoctor({
        mode: bOpts.fromSnapshot ? "snapshot" : "probe",
        configPath: g.doctorConfig,
        client: g.client,
        mcpConfigPaths: g.config.length > 0 ? g.config : undefined,
        onlyServer: bOpts.only,
        failOn: g.failOn,
        ignoredRules: g.ignore,
        tokenizer: g.tokenizer,
        contextWindow: g.contextWindow,
        lockfilePath: g.lockfile,
        snapshotPath: bOpts.fromSnapshot,
        runLiveProbe: !bOpts.fromSnapshot,
        probeOptions: {
          timeoutMs: bOpts.timeout,
          envAllowlist,
          inheritEnv: bOpts.inheritEnv,
          allowInsecure: bOpts.allowInsecure,
        },
      });

      const okProbes = res.report.probes.filter((p) => p.status === "ok");
      if (okProbes.length === 0) {
        io.stderr("No servers succeeded during probe/snapshot; lockfile was not written.");
        exitCode = 2;
        return;
      }

      const lockfile = buildLockfile(
        okProbes.map((p) => ({ serverName: p.serverName, tools: p.tools })),
      );
      const writtenPath = writeLockfile(g.lockfile ?? DEFAULT_LOCKFILE_NAME, lockfile);
      io.stdout(`Baseline written to ${writtenPath} (${okProbes.length} server(s)).\n`);
      exitCode = 0;
    });

  program
    .command("init")
    .description("Write a starter .mcp-doctor.json configuration file")
    .option("--force", "Overwrite existing .mcp-doctor.json")
    .action((iOpts: { force?: boolean | undefined }) => {
      const target = path.resolve(process.cwd(), ".mcp-doctor.json");
      if (fs.existsSync(target) && !iOpts.force) {
        io.stderr(`.mcp-doctor.json already exists at ${target}. Pass --force to overwrite.`);
        exitCode = 2;
        return;
      }
      fs.writeFileSync(target, createStarterConfigText(), "utf8");
      io.stdout(`Created ${target}\n`);
      exitCode = 0;
    });

  program
    .command("rules")
    .description("List all rules with IDs, categories, and severities")
    .action(() => {
      const g = program.opts<GlobalCliOpts>();
      const rules = getAllRuleMetadata();
      if (g.format === "json") {
        io.stdout(JSON.stringify(rules, null, 2) + "\n");
      } else {
        for (const r of rules) {
          io.stdout(
            `${r.id.padEnd(14)} [${r.defaultSeverity.toUpperCase().padEnd(8)}] (${r.category.padEnd(8)}) ${r.title}\n`,
          );
        }
      }
      exitCode = 0;
    });

  program
    .command("explain <ruleId>")
    .description("Show detailed rationale, examples, limitations, and remediation for a rule")
    .action((ruleId: string) => {
      const rule = getRuleById(ruleId);
      if (!rule) {
        io.stderr(`Unknown rule ID: "${ruleId}". Run 'mcp-doctor rules' to see available rules.`);
        exitCode = 2;
        return;
      }
      const m = rule.meta;
      io.stdout(
        [
          `${m.id} — ${m.title}`,
          `Category: ${m.category} | Default Severity: ${m.defaultSeverity} | Confidence: ${m.defaultConfidence}`,
          "",
          `Description:\n  ${m.description}`,
          "",
          `Rationale:\n  ${m.rationale}`,
          "",
          `Remediation:\n  ${m.remediation}`,
          "",
          `Bad example:\n  ${m.exampleBad}`,
          "",
          `Good example:\n  ${m.exampleGood}`,
          "",
          `Limitations:\n  ${m.limitations}`,
          "",
          `Docs: ${m.docsUrl}`,
          "",
        ].join("\n"),
      );
      exitCode = 0;
    });

  try {
    await program.parseAsync(argv, { from: "user" });
  } catch (err) {
    const code = (err as { code?: string; exitCode?: number } | undefined)?.code;
    if (code === "commander.helpDisplayed" || code === "commander.version") {
      return 0;
    }
    if (err instanceof ConfigValidationError) {
      io.stderr(`Configuration error: ${err.message}`);
      return 2;
    }
    if (code?.startsWith("commander.")) {
      return 2;
    }
    io.stderr(`Error: ${err instanceof Error ? err.message : String(err)}`);
    return 2;
  }

  return exitCode;
}
