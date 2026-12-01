# Architecture & Engineering Decisions

This document records verified facts, dependency justifications, protocol/client discrepancies, and key design decisions for `mcp-doctor`.

---

## 1. Package Name (`@gogofady/mcp-doctor`, binary `mcp-doctor`)

- Checked `npm view mcp-doctor` -> taken (`mcp-doctor@0.1.1`).
- Checked `npm view mcp-doctor-cli` -> taken (`mcp-doctor-cli@0.1.0`).
- Checked `npm view @gogofady/mcp-doctor` -> available (404).
- **Decision**: Publish under `@gogofady/mcp-doctor` with `"bin": { "mcp-doctor": "./dist/bin.js" }` and `"publishConfig": { "access": "public" }`.

---

## 2. Verified MCP Protocol & SDK Details

- Installed `@modelcontextprotocol/sdk@1.32.2`.
- Verified from `node_modules/@modelcontextprotocol/sdk/dist/esm/types.d.ts`:
  - `LATEST_PROTOCOL_VERSION = "2025-11-25"`
  - `DEFAULT_NEGOTIATED_PROTOCOL_VERSION = "2025-03-26"`
  - `SUPPORTED_PROTOCOL_VERSIONS` is exported by `@modelcontextprotocol/sdk/types.js`.
  - Uses `zod/v4` internally (`^3.25 || ^4.0` peer/dependency).
- Verified from `node_modules/@modelcontextprotocol/sdk/dist/esm/client/`:
  - `Client.connect(transport, options)` sends `initialize`, validates `SUPPORTED_PROTOCOL_VERSIONS.includes(result.protocolVersion)`, calls `transport.setProtocolVersion(result.protocolVersion)` if present, and sends `notifications/initialized`.
  - `Client` does not expose a getter for the negotiated `protocolVersion`, so `probe` wraps the SDK `Transport` to observe the `initialize` result's `protocolVersion` and capture `onerror` stdout JSON-RPC framing errors (`MCPD-HLT-008`) without re-implementing the protocol.
  - `StdioClientTransport` uses `cross-spawn` with `shell: false` and `getDefaultEnvironment()` (minimal safe baseline env). However, `StdioClientTransport.close()` only calls `child.kill("SIGTERM")`/`child.kill("SIGKILL")` on the immediate child PID rather than the full process tree. `probe` explicitly records `transport.pid` and kills the entire process tree on completion, timeout, or `SIGINT`/`SIGTERM` (`taskkill /PID <pid> /T /F` on Windows; process-group/descendant kill on POSIX).
- **Discrepancy note**: Some external summaries reference a newer stateless MCP draft removing `initialize`. The official installed `@modelcontextprotocol/sdk@1.32.2` implements stateful `initialize` -> `notifications/initialized` over `StdioClientTransport`, `StreamableHTTPClientTransport`, and legacy `SSEClientTransport`. `mcp-doctor` follows the official installed SDK.

---

## 3. Verified Client Config Locations & Schemas

- **Claude Desktop** (`claude_desktop_config.json`, key `mcpServers`):
  - macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`
  - Windows: `%APPDATA%\Claude\claude_desktop_config.json`
  - Linux: `~/.config/Claude/claude_desktop_config.json`
- **Claude Code**:
  - User/local scope: `~/.claude.json` (both top-level `mcpServers` and `projects.<path>.mcpServers`).
  - Project scope: `.mcp.json` in `cwd` and ancestor directories up to the git root (`.git`). Key `mcpServers`. Supports `${VAR}` / `${VAR:-default}` expansion.
- **Cursor**:
  - Global: `~/.cursor/mcp.json`
  - Project: `.cursor/mcp.json` in `cwd` and ancestors up to git root. Key `mcpServers`. Supports `command`/`args`/`env` and `url`/`headers` and `${env:VAR}` interpolation.
- **VS Code**:
  - Project: `.vscode/mcp.json`
  - User: macOS `~/Library/Application Support/Code/User/mcp.json`, Windows `%APPDATA%\Code\User\mcp.json`, Linux `~/.config/Code/User/mcp.json`.
  - Key is `servers` (not `mcpServers`), with optional top-level `inputs` array (`${input:<id>}`). Discovery is scoped to `.vscode/mcp.json` and user `Code/User/mcp.json` for `vscode`, tolerating JSONC comments and trailing commas via `jsonc-parser`.
- **Windsurf**:
  - Global: `~/.codeium/windsurf/mcp_config.json`
  - Key `mcpServers`. Supports `serverUrl` (Windsurf convention) as well as `url` for remote servers, plus `${env:VAR}` interpolation.

---

## 4. Runtime Dependency Justifications

Every runtime dependency is intentional and minimal:

1. `@modelcontextprotocol/sdk` — Official MCP client, JSON-RPC framing, and `stdio` / `StreamableHTTP` / `SSE` transports.
2. `commander` — Mature, zero-dependency CLI parser for subcommands, repeatable flags, and help text.
3. `picocolors` — Tiny (~3 KB) ANSI color helper respecting `NO_COLOR` and non-TTY environments.
4. `zod` — Strict runtime schema validation for `.mcp-doctor.json` and `z.toJSONSchema()` generation (already required as a peer/dep by `@modelcontextprotocol/sdk`).
5. `ajv` + `ajv-formats` — Real JSON Schema validation (draft-07 / 2020-12) for `MCPD-HLT-005` tool `inputSchema` linting (also already in `@modelcontextprotocol/sdk`'s dependency tree, so zero extra install weight).
6. `jsonc-parser` — Official VS Code JSON-with-comments/trailing-commas parser with exact offset-to-line/column error reporting for malformed configs.
7. `js-tiktoken` _(optionalDependency)_ — Enables `--tokenizer tiktoken` (`cl100k_base`) without forcing a ~5 MB BPE payload onto users who only want the fast default heuristic estimator.

---

## 5. TypeScript & Tooling Choices

- TypeScript `^5.9.3` (pinned `<6.1.0` to satisfy `typescript-eslint@8.74.0` peer requirement while `typescript@7.0.2` is `latest`).
- Strict compiler flags: `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `verbatimModuleSyntax`, `NodeNext` ESM resolution.
- `tsup` produces ESM library (`dist/index.js`), CJS compatibility bundle (`dist/index.cjs`), type declarations (`dist/index.d.ts`), and the executable CLI bin (`dist/bin.js`) with `#!/usr/bin/env node`.

---

## 6. Security & Heuristic Boundaries

- `scan` never executes commands or connects to URLs from discovered configs.
- `probe` requires explicit confirmation in interactive terminals or `--yes` in CI/non-TTY environments, runs stdio servers with a minimal safe environment, enforces timeouts, and kills full process trees.
- Secret redaction (`src/util/redact.ts`) runs across config evidence, stderr captures, and all report formats (`terminal`, `json`, `sarif`, `html`, `markdown`).
- All security and context rules are documented heuristics with explicit limitations in `docs/RULES.md`; zero findings never guarantees a server is safe.

---

## 7. GitHub Publish Transport Note

- `package-lock.json` (~180 KB) and `test/schemas/sarif-2.1.0.schema.json` (~112 KB) were generated and verified locally, while commits in this environment without local `git` were pushed via GitHub MCP `push_files`. To avoid lossy transcription of >100 KB generated JSON over text tool arguments, CI workflows fall back cleanly to `npm install` when `package-lock.json` is absent and the SARIF validation test falls back to `https://json.schemastore.org/sarif-2.1.0.json` if the local fixture schema is absent. Commit the local `package-lock.json` once local `git` is available.
