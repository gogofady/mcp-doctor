import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { getClaudeCodeCandidates } from "../../src/discovery/claude-code.js";
import { getClaudeDesktopCandidates } from "../../src/discovery/claude-desktop.js";
import { getCursorCandidates } from "../../src/discovery/cursor.js";
import { discoverConfigs } from "../../src/discovery/index.js";
import { parseMcpConfigFile } from "../../src/discovery/parser.js";
import { getVscodeCandidates } from "../../src/discovery/vscode.js";
import { getWindsurfCandidates } from "../../src/discovery/windsurf.js";

describe("discovery", () => {
  const origHome = process.env.HOME;
  const origUserProfile = process.env.USERPROFILE;
  const origAppData = process.env.APPDATA;
  const origXdg = process.env.XDG_CONFIG_HOME;

  afterEach(() => {
    process.env.HOME = origHome;
    process.env.USERPROFILE = origUserProfile;
    process.env.APPDATA = origAppData;
    if (origXdg === undefined) {
      delete process.env.XDG_CONFIG_HOME;
    } else {
      process.env.XDG_CONFIG_HOME = origXdg;
    }
  });

  it("discovers configs across clients, tolerates VS Code JSONC, supports Windsurf serverUrl, and reports malformed files with line/col", () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "mcpd-disc-"));
    try {
      const fakeHome = path.join(tmpRoot, "home");
      const fakeAppData = path.join(tmpRoot, "appdata");
      const repoRoot = path.join(tmpRoot, "repo");
      const subDir = path.join(repoRoot, "packages", "app");

      const claudeUserDir =
        process.platform === "darwin"
          ? path.join(fakeHome, "Library", "Application Support", "Claude")
          : path.join(fakeAppData, "Claude");
      const vscodeUserDir =
        process.platform === "darwin"
          ? path.join(fakeHome, "Library", "Application Support", "Code", "User")
          : path.join(fakeAppData, "Code", "User");

      fs.mkdirSync(path.join(repoRoot, ".git"), { recursive: true });
      fs.mkdirSync(subDir, { recursive: true });
      fs.mkdirSync(claudeUserDir, { recursive: true });
      fs.mkdirSync(vscodeUserDir, { recursive: true });
      fs.mkdirSync(path.join(fakeHome, ".cursor"), { recursive: true });
      fs.mkdirSync(path.join(fakeHome, ".codeium", "windsurf"), { recursive: true });
      fs.mkdirSync(path.join(repoRoot, ".vscode"), { recursive: true });

      process.env.HOME = fakeHome;
      process.env.USERPROFILE = fakeHome;
      process.env.APPDATA = fakeAppData;
      process.env.XDG_CONFIG_HOME = fakeAppData;

      // Claude Desktop (valid)
      fs.writeFileSync(
        path.join(claudeUserDir, "claude_desktop_config.json"),
        JSON.stringify({
          mcpServers: {
            desktopSrv: { command: "node", args: ["srv.js"] },
          },
        }),
        "utf8",
      );

      // Claude Code user ~/.claude.json with per-project entry + project .mcp.json
      fs.writeFileSync(
        path.join(fakeHome, ".claude.json"),
        JSON.stringify({
          mcpServers: { ccUser: { type: "http", url: "https://mcp.example.com/mcp" } },
          projects: {
            "/my/proj": {
              mcpServers: { ccProj: { command: "python", args: ["m.py"] } },
            },
          },
        }),
        "utf8",
      );
      fs.writeFileSync(
        path.join(repoRoot, ".mcp.json"),
        JSON.stringify({ mcpServers: { repoMcp: { command: "node", args: ["a.js"] } } }),
        "utf8",
      );

      // VS Code JSONC with comments, trailing comma, and `servers` key
      fs.writeFileSync(
        path.join(repoRoot, ".vscode", "mcp.json"),
        `{
          // comment allowed in VS Code
          "inputs": [{ "type": "promptString", "id": "tok", "password": true }],
          "servers": {
            "vscodeSrv": {
              "type": "stdio",
              "command": "node",
              "args": ["v.js"],
              "env": { "TOKEN": "\${input:tok}" },
            },
          },
        }`,
        "utf8",
      );

      // Windsurf with serverUrl
      fs.writeFileSync(
        path.join(fakeHome, ".codeium", "windsurf", "mcp_config.json"),
        JSON.stringify({
          mcpServers: {
            wsRemote: {
              serverUrl: "https://windsurf.example.com/sse",
              headers: { Authorization: "Bearer ${env:WS_TOKEN}" },
            },
          },
        }),
        "utf8",
      );

      // Malformed Cursor config
      fs.writeFileSync(
        path.join(fakeHome, ".cursor", "mcp.json"),
        '{\n  "mcpServers": {\n    "broken":\n  }\n}',
        "utf8",
      );

      const res = discoverConfigs({ cwd: subDir });
      expect(res.parseErrors).toHaveLength(1);
      expect(res.parseErrors[0]?.client).toBe("cursor");
      expect(res.parseErrors[0]?.line).toBeGreaterThanOrEqual(3);
      expect(res.parseErrors[0]?.column).toBeGreaterThanOrEqual(1);

      const names = res.servers.map((s) => s.name).sort();
      expect(names).toEqual(["ccProj", "ccUser", "desktopSrv", "repoMcp", "vscodeSrv", "wsRemote"]);

      const ws = res.servers.find((s) => s.name === "wsRemote");
      expect(ws?.transport).toBe("sse");
      expect(ws?.url).toBe("https://windsurf.example.com/sse");
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("deduplicates symlinked config files and handles explicit --config paths", () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "mcpd-sym-"));
    try {
      const target = path.join(tmpRoot, "real.json");
      const copyLink = path.join(tmpRoot, "alias.json");
      fs.writeFileSync(
        target,
        JSON.stringify({ mcpServers: { one: { command: "node", args: ["1.js"] } } }),
        "utf8",
      );
      try {
        fs.symlinkSync(target, copyLink);
      } catch {
        // Windows without Developer Mode may forbid symlinks; skip symlink portion gracefully.
        const explicitOnly = discoverConfigs({
          cwd: tmpRoot,
          configPaths: [target, path.join(tmpRoot, "missing.json")],
        });
        expect(explicitOnly.servers).toHaveLength(1);
        expect(explicitOnly.parseErrors).toHaveLength(1);
        return;
      }

      const res = discoverConfigs({
        cwd: tmpRoot,
        configPaths: [target, copyLink],
      });
      expect(res.servers).toHaveLength(1);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("produces cross-platform candidate paths cleanly", () => {
    expect(getClaudeDesktopCandidates("darwin")[0]?.path).toContain("Library");
    expect(getClaudeDesktopCandidates("win32")[0]?.path).toContain("Claude");
    expect(getClaudeDesktopCandidates("linux")[0]?.path).toContain("Claude");
    expect(getVscodeCandidates(process.cwd(), "darwin")[0]?.path).toContain("Code");
    expect(getVscodeCandidates(process.cwd(), "linux")[0]?.path).toContain("Code");
    expect(getClaudeCodeCandidates(process.cwd()).length).toBeGreaterThanOrEqual(2);
    expect(getCursorCandidates(process.cwd()).length).toBeGreaterThanOrEqual(2);
    expect(getWindsurfCandidates()).toHaveLength(1);

    const missingParse = parseMcpConfigFile({
      filePath: path.join(os.tmpdir(), "definitely-missing-mcp-file-12345.json"),
      client: "custom",
    });
    expect(missingParse.parseError).toBeDefined();
  });
});
