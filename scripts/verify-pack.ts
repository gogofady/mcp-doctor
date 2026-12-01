import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const isWin = process.platform === "win32";
const npmExe = isWin ? "npm.cmd" : "npm";
const repoRoot = process.cwd();
const fixtureServer = path.resolve(repoRoot, "test/fixtures/servers/healthy.mjs");

function quoteWinArg(arg: string): string {
  return /[\s"]/.test(arg) ? `"${arg.replaceAll('"', '\\"')}"` : arg;
}

function runCmd(cmd: string, args: string[], cwd: string): string {
  if (isWin) {
    const commandLine = [quoteWinArg(cmd), ...args.map(quoteWinArg)].join(" ");
    return execFileSync(process.env.ComSpec ?? "cmd.exe", ["/d", "/s", "/c", commandLine], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      windowsVerbatimArguments: true,
    });
  }
  return execFileSync(cmd, args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

const packOut = runCmd(npmExe, ["pack", "--silent"], repoRoot).trim();
const tarballName = packOut.split(/\r?\n/).pop()?.trim() ?? "";
if (!tarballName.endsWith(".tgz")) {
  throw new Error(`Unexpected npm pack output: ${packOut}`);
}
const absTarball = path.resolve(repoRoot, tarballName);
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mcpd-pack-"));

try {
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

  runCmd(npmExe, ["init", "-y"], tmpDir);
  runCmd(npmExe, ["install", absTarball], tmpDir);

  const binPath = path.join(
    tmpDir,
    "node_modules",
    ".bin",
    isWin ? "mcp-doctor.cmd" : "mcp-doctor",
  );

  // Also ensure the installed bin target can run even if a local tarball extracted 0644.
  const installedBinTarget = path.join(tmpDir, "node_modules/@gogofady/mcp-doctor/dist/bin.js");
  if (!isWin && fs.existsSync(installedBinTarget)) {
    const mode = fs.statSync(installedBinTarget).mode & 0o777;
    if ((mode & 0o111) === 0) {
      throw new Error(`Installed bin target is not executable (mode=${mode.toString(8)})`);
    }
  }

  const versionOut = runCmd(binPath, ["--version"], tmpDir).trim();
  if (!/^\d+\.\d+\.\d+/.test(versionOut)) {
    throw new Error(`Unexpected --version output: ${versionOut}`);
  }

  const scanJson = runCmd(binPath, ["scan", "--config", mcpConfigPath, "--format", "json"], tmpDir);
  const parsedScan = JSON.parse(scanJson) as { summary?: { serversDiscovered?: number } };
  if (parsedScan.summary?.serversDiscovered !== 1) {
    throw new Error(`Expected 1 server in scan output, got: ${scanJson}`);
  }

  const probeMd = runCmd(
    binPath,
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
