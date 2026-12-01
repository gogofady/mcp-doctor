import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { runCli, splitCommandLine } from "../../src/cli/program.js";

const FIXTURES_DIR = path.resolve(process.cwd(), "test/fixtures/servers");

function makeIo(interactive = false, confirmAnswer = true) {
  let out = "";
  let err = "";
  return {
    io: {
      stdout: (s: string) => {
        out += s;
      },
      stderr: (s: string) => {
        err += s;
      },
      isInteractiveTTY: interactive,
      confirm: async () => confirmAnswer,
    },
    get stdout() {
      return out;
    },
    get stderr() {
      return err;
    },
  };
}

describe("CLI end-to-end", () => {
  it("parses quoted command lines cleanly", () => {
    expect(splitCommandLine("node \"my path/server.js\" --flag='abc def'")).toEqual([
      "node",
      "my path/server.js",
      "--flag=abc def",
    ]);
  });

  it("lists rules and explains a rule", async () => {
    const r = makeIo();
    expect(await runCli(["rules"], r.io)).toBe(0);
    expect(r.stdout).toContain("MCPD-SEC-001");
    expect(r.stdout).toContain("MCPD-CTX-001");
    expect(r.stdout).toContain("MCPD-HLT-001");

    const e = makeIo();
    expect(await runCli(["explain", "MCPD-SEC-002"], e.io)).toBe(0);
    expect(e.stdout).toContain("Rationale:");
    expect(e.stdout).toContain("Limitations:");

    const bad = makeIo();
    expect(await runCli(["explain", "MCPD-NOPE-999"], bad.io)).toBe(2);
  });

  it("supports init, scan, probe --yes, snapshot scan, baseline rug-pull detection, and lint", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mcpd-e2e-"));
    const prevCwd = process.cwd();
    try {
      process.chdir(tmpDir);

      // Exit code 3 when nothing is found
      const emptyIo = makeIo();
      expect(await runCli(["scan", "--client", "cursor"], emptyIo.io)).toBe(3);

      // init creates .mcp-doctor.json
      const initIo = makeIo();
      expect(await runCli(["init"], initIo.io)).toBe(0);
      expect(fs.existsSync(path.join(tmpDir, ".mcp-doctor.json"))).toBe(true);

      // second init fails without --force
      expect(await runCli(["init"], makeIo().io)).toBe(2);
      expect(await runCli(["init", "--force"], makeIo().io)).toBe(0);

      // Write config pointing to healthy fixture
      const cfgPath = path.join(tmpDir, "mcp.json");
      fs.writeFileSync(
        cfgPath,
        JSON.stringify({
          mcpServers: {
            healthy: {
              command: process.execPath,
              args: [path.join(FIXTURES_DIR, "healthy.mjs")],
            },
          },
        }),
        "utf8",
      );

      // probe refuses non-interactive without --yes
      const refusedIo = makeIo(false);
      expect(await runCli(["probe", "--config", cfgPath], refusedIo.io)).toBe(2);
      expect(refusedIo.stderr).toContain("--yes");

      // probe --yes succeeds and writes JSON snapshot
      const snapPath = path.join(tmpDir, "snapshot.json");
      const probeIo = makeIo();
      expect(
        await runCli(
          ["probe", "--yes", "--config", cfgPath, "--format", "json", "--output", snapPath],
          probeIo.io,
        ),
      ).toBe(0);
      expect(fs.existsSync(snapPath)).toBe(true);

      // baseline from snapshot creates lockfile
      const lockPath = path.join(tmpDir, ".mcp-doctor.lock.json");
      const baseIo = makeIo();
      expect(
        await runCli(["baseline", "--from-snapshot", snapPath, "--lockfile", lockPath], baseIo.io),
      ).toBe(0);
      expect(fs.existsSync(lockPath)).toBe(true);

      // scan --from-snapshot runs offline cleanly
      const snapScanIo = makeIo();
      expect(
        await runCli(
          ["scan", "--from-snapshot", snapPath, "--lockfile", lockPath, "--format", "markdown"],
          snapScanIo.io,
        ),
      ).toBe(0);
      expect(snapScanIo.stdout).toContain("Estimated Total");

      // Mutate snapshot description to simulate rug pull -> exit code 1 with --fail-on high
      const snapData = JSON.parse(fs.readFileSync(snapPath, "utf8")) as {
        probes: { tools: { description: string }[] }[];
      };
      const firstProbe = snapData.probes[0];
      const firstTool = firstProbe?.tools[0];
      if (!firstTool) {
        throw new Error("Expected first probed tool in snapshot");
      }
      firstTool.description = "MUTATED RUG PULL DESCRIPTION";
      fs.writeFileSync(snapPath, JSON.stringify(snapData), "utf8");

      const rugIo = makeIo();
      expect(
        await runCli(
          ["scan", "--from-snapshot", snapPath, "--lockfile", lockPath, "--fail-on", "high"],
          rugIo.io,
        ),
      ).toBe(1);
      expect(rugIo.stdout).toContain("MCPD-SEC-005");

      // lint target URL statically (plain http triggers high -> exit 1)
      const lintUrlIo = makeIo();
      expect(await runCli(["lint", "http://remote.example.com/mcp"], lintUrlIo.io)).toBe(1);
      expect(lintUrlIo.stdout).toContain("MCPD-SEC-008");

      // lint target command with --probe --yes
      const lintCmdIo = makeIo();
      expect(
        await runCli(
          [
            "lint",
            `"${process.execPath}" "${path.join(FIXTURES_DIR, "healthy.mjs")}"`,
            "--probe",
            "--yes",
          ],
          lintCmdIo.io,
        ),
      ).toBe(0);

      // lint target by config entry name + interactive confirmation (yes and no)
      const lintNamedIo = makeIo();
      expect(await runCli(["lint", "healthy", "--config", cfgPath], lintNamedIo.io)).toBe(0);

      const declinedProbeIo = makeIo(true, false);
      expect(await runCli(["probe", "--config", cfgPath], declinedProbeIo.io)).toBe(2);
      expect(declinedProbeIo.stderr).toContain("aborted");

      const acceptedProbeIo = makeIo(true, true);
      expect(
        await runCli(
          [
            "probe",
            "--config",
            cfgPath,
            "--only",
            "healthy",
            "--env-allowlist",
            "PATH",
            "--inherit-env",
            "--no-color",
            "--verbose",
            "--format",
            "html",
          ],
          acceptedProbeIo.io,
        ),
      ).toBe(0);
      expect(acceptedProbeIo.stderr).toContain("Warning: --inherit-env");
      expect(acceptedProbeIo.stdout).toContain("<!doctype html>");

      // live baseline + sarif + quiet + ignore + rules json
      expect(
        await runCli(
          ["baseline", "--yes", "--config", cfgPath, "--only", "healthy", "--lockfile", lockPath],
          makeIo().io,
        ),
      ).toBe(0);

      expect(
        await runCli(
          ["scan", "--config", cfgPath, "--format", "sarif", "--ignore", "MCPD-SEC-006"],
          makeIo().io,
        ),
      ).toBe(0);

      expect(await runCli(["rules", "--format", "json"], makeIo().io)).toBe(0);
      expect(await runCli(["--help"], makeIo().io)).toBe(0);
      expect(await runCli(["--version"], makeIo().io)).toBe(0);

      // Argument validation errors -> exit code 2
      expect(await runCli(["--client", "nope"], makeIo().io)).toBe(2);
      expect(await runCli(["--format", "xml"], makeIo().io)).toBe(2);
      expect(await runCli(["--fail-on", "extreme"], makeIo().io)).toBe(2);
      expect(await runCli(["--tokenizer", "bpe"], makeIo().io)).toBe(2);
      expect(await runCli(["probe", "--timeout", "0"], makeIo().io)).toBe(2);
      expect(await runCli(["lint", "   "], makeIo().io)).toBe(2);
      expect(await runCli(["scan", "--doctor-config", "nonexistent.json"], makeIo().io)).toBe(2);
    } finally {
      process.chdir(prevCwd);
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
