import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const isWin = process.platform === "win32";
const repoRoot = process.cwd();
const fixtureServer = path.resolve(repoRoot, "test/fixtures/servers/healthy.mjs");
const npmCliJs = path.join(path.dirname(process.execPath), "node_modules/npm/bin/npm-cli.js");

function runNpm(args: string[], cwd: string): string {
  if (isWin && fs.existsSync(npmCliJs)) {
    return execFileSync(process.execPath, [npmCliJs, ...args], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  }
  return execFileSync(isWin ? "npm.cmd" : "npm", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function runInstalledCli(
  binPath: string,
  installedBinTarget: string,
  args: string[],
  cwd: string,
): string {
  if (isWin) {
    return execFileSync(process.execPath, [installedBinTarget, ...args], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  }
  return execFileSync(binPath, args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

let currentStep = "init";

try {
  currentStep = "npm-pack";
  const packOut = runNpm(["pack", "--silent"], repoRoot).trim();
  const tarballName = packOut.split(/\r?\n/).pop()?.trim() ?? "";
  if (!tarballName.endsWith(".tgz")) {
    throw new Error(`Unexpected npm pack output: ${packOut}`);
  }
  const absTarball = path.resolve(repoRoot, tarballName);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mcpd-pack-"));

  try {
    currentStep = "write-config";
    const mcpConfigPath = path.join(tmpDir, "mcp.json");
    fs.writeFileSync(
      mcpConfigPath,
      JSON.stringify(
        {
          mcpServers: {
            healthy: {
              command: process.execPath,
              args: [fixtureServer],
            },
          },
        },
        null,
        2,
      ),
      "utf8",
    );

    currentStep = "npm-init";
    runNpm(["init", "-y"], tmpDir);
    currentStep = "npm-install-tarball";
    runNpm(["install", absTarball], tmpDir);

    const binPath = path.join(
      tmpDir,
      "node_modules",
      ".bin",
      isWin ? "mcp-doctor.cmd" : "mcp-doctor",
    );

    currentStep = "check-bin-mode";
    const installedBinTarget = path.join(tmpDir, "node_modules/@gogofady/mcp-doctor/dist/bin.js");
    if (!fs.existsSync(binPath) || !fs.existsSync(installedBinTarget)) {
      throw new Error(`Missing installed CLI shim (${binPath}) or target (${installedBinTarget})`);
    }
    if (!isWin) {
      const mode = fs.statSync(installedBinTarget).mode & 0o777;
      if ((mode & 0o111) === 0) {
        throw new Error(`Installed bin target is not executable (mode=${mode.toString(8)})`);
      }
    }

    currentStep = "cli-version";
    const versionOut = runInstalledCli(binPath, installedBinTarget, ["--version"], tmpDir).trim();
    if (!/^\d+\.\d+\.\d+/.test(versionOut)) {
      throw new Error(`Unexpected --version output: ${versionOut}`);
    }

    currentStep = "cli-scan";
    const scanJson = runInstalledCli(
      binPath,
      installedBinTarget,
      ["scan", "--config", mcpConfigPath, "--format", "json"],
      tmpDir,
    );
    const parsedScan = JSON.parse(scanJson) as { summary?: { serversDiscovered?: number } };
    if (parsedScan.summary?.serversDiscovered !== 1) {
      throw new Error(`Expected 1 server in scan output, got: ${scanJson}`);
    }

    currentStep = "cli-probe";
    const probeMd = runInstalledCli(
      binPath,
      installedBinTarget,
      ["probe", "--yes", "--config", mcpConfigPath, "--format", "markdown"],
      tmpDir,
    );
    if (!probeMd.includes("healthy")) {
      throw new Error(`Expected 'healthy' in probe markdown output:\n${probeMd}`);
    }

    console.log(
      `Verified npm pack & clean-temp CLI execution cleanly (version=${versionOut}, bin=${binPath})`,
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    fs.rmSync(absTarball, { force: true });
  }
} catch (err) {
  const e = err as { message?: string; status?: number; stdout?: string; stderr?: string };
  const details = `[verify-pack:${currentStep}] status=${e.status ?? "?"} msg=${e.message ?? String(err)} stdout=${(e.stdout ?? "").slice(0, 300)} stderr=${(e.stderr ?? "").slice(0, 300)}`;
  if (process.env.GITHUB_ACTIONS === "true") {
    console.log(`::error::${details.replace(/\r?\n/g, " ")}`);
  }
  console.error(details);
  process.exit(1);
}
