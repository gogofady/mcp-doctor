import fs from "node:fs";
import path from "node:path";
import { runAnalyzers } from "./analyzers/runner.js";
import {
  buildLockfile,
  DEFAULT_LOCKFILE_NAME,
  readLockfile,
  type BaselineLockfile,
} from "./baseline/lockfile.js";
import { loadDoctorConfig, type DoctorConfig } from "./config/loader-exports.js";
import { discoverConfigs, type ClientFilter } from "./discovery/index.js";
import { probeServer, type ProbeServerOptions } from "./probe/prober.js";
import { buildDoctorReport } from "./report/builder.js";
import { createTokenEstimator } from "./tokens/estimator.js";
import { buildTokenFootprint } from "./tokens/footprint.js";
import type {
  DiscoveredServer,
  DiscoveryResult,
  DoctorReport,
  ServerProbeResult,
  Severity,
  TokenizerMode,
} from "./types.js";

export const PACKAGE_VERSION = "0.1.1";

export interface RunDoctorOptions {
  mode: DoctorReport["mode"];
  cwd?: string | undefined;
  configPath?: string | undefined;
  client?: ClientFilter | undefined;
  mcpConfigPaths?: string[] | undefined;
  onlyServer?: string | undefined;
  failOn?: Severity | undefined;
  ignoredRules?: string[] | undefined;
  tokenizer?: TokenizerMode | undefined;
  contextWindow?: number | undefined;
  lockfilePath?: string | undefined;
  snapshotPath?: string | undefined;
  probeOptions?: ProbeServerOptions | undefined;
  customDiscovery?: DiscoveryResult | undefined;
  runLiveProbe?: boolean | undefined;
}

export interface RunDoctorResult {
  report: DoctorReport;
  baseline?: BaselineLockfile | undefined;
  warnings: string[];
  nothingFound: boolean;
}

function loadSnapshot(snapshotPath: string): {
  discovery: DiscoveryResult;
  probes: ServerProbeResult[];
} {
  const resolved = path.resolve(snapshotPath);
  const raw = fs.readFileSync(resolved, "utf8").replace(/^\uFEFF/, "");
  const parsed = JSON.parse(raw) as unknown;
  if (!parsed || typeof parsed !== "object" || !("discovery" in parsed) || !("probes" in parsed)) {
    throw new Error(`Invalid snapshot file: ${resolved}`);
  }
  const snap = parsed as Partial<DoctorReport>;
  if (!snap.discovery || !Array.isArray(snap.discovery.servers) || !Array.isArray(snap.probes)) {
    throw new Error(`Invalid snapshot file: ${resolved}`);
  }
  const servers: DiscoveredServer[] = snap.discovery.servers.map((s) => ({
    ...s,
    rawEntry: {},
  }));
  return {
    discovery: {
      scannedFiles: snap.discovery.scannedFiles,
      parseErrors: snap.discovery.parseErrors,
      servers,
    },
    probes: snap.probes,
  };
}

/**
 * Executes discovery, optional probing, token footprint calculation, rule analysis, and report assembly.
 */
export async function runDoctor(options: RunDoctorOptions): Promise<RunDoctorResult> {
  const cwd = options.cwd ?? process.cwd();
  const warnings: string[] = [];

  const loadedCfg = loadDoctorConfig(cwd, options.configPath);
  const config: DoctorConfig = loadedCfg.config;

  const effectiveTokenizer = options.tokenizer ?? config.tokenizer;
  const effectiveContextWindow = options.contextWindow ?? config.contextWindow;
  const effectiveFailOn: Severity = options.failOn ?? config.failOn ?? "high";

  let discovery: DiscoveryResult;
  let probes: ServerProbeResult[] = [];

  if (options.snapshotPath) {
    const snap = loadSnapshot(options.snapshotPath);
    discovery = snap.discovery;
    probes = snap.probes;
  } else if (options.customDiscovery) {
    discovery = options.customDiscovery;
  } else {
    discovery = discoverConfigs({
      client: options.client ?? "all",
      configPaths: options.mcpConfigPaths,
      cwd,
      ignoredServers: config.ignoredServers,
    });
  }

  if (options.onlyServer) {
    const target = options.onlyServer;
    discovery = {
      ...discovery,
      servers: discovery.servers.filter((s) => s.name === target),
    };
    probes = probes.filter((p) => p.serverName === target);
  }

  const nothingFound =
    discovery.servers.length === 0 &&
    discovery.parseErrors.length === 0 &&
    discovery.scannedFiles.length === 0;

  if (options.runLiveProbe && !options.snapshotPath && discovery.servers.length > 0) {
    const probed: ServerProbeResult[] = [];
    for (const srv of discovery.servers) {
      const serverPolicy = config.servers[srv.name];
      const mergedEnvAllowlist = [
        ...(options.probeOptions?.envAllowlist ?? []),
        ...(serverPolicy?.envAllowlist ?? []),
      ];
      const res = await probeServer(srv, {
        ...options.probeOptions,
        envAllowlist: mergedEnvAllowlist,
        allowInsecure: options.probeOptions?.allowInsecure ?? serverPolicy?.allowInsecure,
        clientVersion: PACKAGE_VERSION,
      });
      probed.push(res);
    }
    probes = probed;
  }

  const { estimator, fallbackWarning } = await createTokenEstimator(effectiveTokenizer);
  if (fallbackWarning) {
    warnings.push(fallbackWarning);
  }

  const { footprint, toolsByServerId } = buildTokenFootprint({
    servers: discovery.servers,
    probes,
    estimator,
    contextWindow: effectiveContextWindow,
  });

  const lockfilePath = path.resolve(cwd, options.lockfilePath ?? DEFAULT_LOCKFILE_NAME);
  let baseline: BaselineLockfile | undefined;
  try {
    baseline = readLockfile(lockfilePath);
  } catch (err) {
    warnings.push(
      `Ignoring unreadable baseline lockfile (${lockfilePath}): ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  const findings = runAnalyzers(
    {
      discovery,
      probes,
      footprint,
      toolsByServerId,
      baseline,
      config,
    },
    { ignoredRules: options.ignoredRules },
  );

  const report = buildDoctorReport({
    version: PACKAGE_VERSION,
    mode: options.mode,
    discovery,
    probes,
    tokenFootprint: footprint,
    findings,
    failOn: effectiveFailOn,
  });

  const okProbes = probes.filter((p) => p.status === "ok");
  const generatedBaseline =
    okProbes.length > 0
      ? buildLockfile(okProbes.map((p) => ({ serverName: p.serverName, tools: p.tools })))
      : undefined;

  return {
    report,
    baseline: generatedBaseline,
    warnings,
    nothingFound,
  };
}
