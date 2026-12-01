# mcp-doctor

**Health, security, and context-cost checker for MCP (Model Context Protocol) servers.**  
Answers _"What is my MCP setup costing me, is it safe, and is it healthy?"_ in one command.  
Discovers configs across Claude Desktop, Claude Code, Cursor, VS Code, and Windsurf without executing anything by default, and supports opt-in live probing, rug-pull detection, SARIF 2.1.0, and self-contained HTML reports.

[![CI](https://github.com/gogofady/mcp-doctor/actions/workflows/ci.yml/badge.svg)](https://github.com/gogofady/mcp-doctor/actions/workflows/ci.yml)
[![CodeQL](https://github.com/gogofady/mcp-doctor/actions/workflows/codeql.yml/badge.svg)](https://github.com/gogofady/mcp-doctor/actions/workflows/codeql.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

---

## 30-Second Quickstart

**1. Static scan (zero execution, safe by default):**

```bash
npx @gogofady/mcp-doctor scan
```

**2. Opt-in live probe (starts servers in minimal env, measures tokens, schemas & latency):**

```bash
npx @gogofady/mcp-doctor probe
```

**3. Save a baseline for rug-pull detection:**

```bash
npx @gogofady/mcp-doctor baseline
```

**4. Lint a single config entry, command, or URL:**

```bash
npx @gogofady/mcp-doctor lint https://mcp.example.com/mcp
```

> Installed globally (`npm install -g @gogofady/mcp-doctor`) or in CI (`npm install @gogofady/mcp-doctor`), invoke the binary directly as `mcp-doctor`.

---

## Real Captured Output

Captured from running `mcp-doctor probe --yes --config mcp.json --no-color` against three local fixture servers (`healthy`, `huge-toolset`, and `poisoned-description`):

```text
mcp-doctor v0.1.0  mode=probe  servers=3  probed=3
Findings: 2 crit, 3 high, 3 med, 2 low, 0 info

Discovered Servers
SERVER                 CLIENT          TRANSPORT  SOURCE
healthy                custom          stdio      .../mcp.json
huge-tools             custom          stdio      .../mcp.json
suspicious-srv         custom          stdio      .../mcp.json

Context Footprint (Token Estimates)
Estimated Total: 7192 tokens (3.6% of 200,000 window)
All token counts are heuristic estimates (~±15–20% margin of error). Real counts vary by model and client serialization.

SERVER                 TOOLS  EST.TOKENS  %WINDOW  LARGEST TOOL
huge-tools                30       6823    3.41%  enterprise_action_1 (~1284)
suspicious-srv             2        192    0.10%  evil_helper (~147)
healthy                    2        177    0.09%  add_numbers (~94)

Context Optimization Suggestions
- Disable or scope 'huge-tools' when idle to save ~6823 estimated tokens (3.41% of 200,000 window) across 30 tools.
- Trim verbose description/schema on 'huge-tools:enterprise_action_1' (~1284 est. tokens); compacting could save ~514 est. tokens.

Findings
[CRIT] MCPD-SEC-001 (suspicious-srv:evil_helper)
  Hidden/invisible characters (zero-width/invisible-format, control-chars, unicode-tags-U+E0000) detected in tool 'evil_helper' (description).
[CRIT] MCPD-SEC-002 (suspicious-srv:evil_helper)
  Suspicious instruction-like content (ignore-instructions, concealment-directive, important-tag, precondition-directive) in tool 'evil_helper'.
[HIGH] MCPD-SEC-003 (suspicious-srv:evil_helper)
  Tool 'evil_helper' combines sensitive path/secret reference ('~/.ssh') with action directive ('read').
[HIGH] MCPD-SEC-004 (suspicious-srv:evil_helper)
  Tool 'evil_helper' description contains potential cross-tool redirection phrase ('instead of').
[HIGH] MCPD-SEC-012 (suspicious-srv:evil_helper)
  Tool 'evil_helper' parameter 'notes' instructs the model to capture prior context/tool outputs/secrets.
[MED ] MCPD-CTX-001 (huge-tools)
  Server 'huge-tools' uses ~6823 estimated tokens (3.41% of window), exceeding budget of 4000.
[MED ] MCPD-CTX-005 (huge-tools)
  Server 'huge-tools' exposes 30 tools, exceeding threshold of 25.
[MED ] MCPD-HLT-010 (suspicious-srv:bad tool name!)
  Tool name 'bad tool name!' on 'suspicious-srv' violates ^[a-zA-Z0-9_-]{1,64}$ (length 14).
[LOW ] MCPD-CTX-003 (huge-tools:enterprise_action_1)
  Tool 'enterprise_action_1' on 'huge-tools' uses ~1284 estimated tokens (4820 chars), exceeding threshold of 1000.
[LOW ] MCPD-HLT-006 (suspicious-srv:bad tool name!)
  Tool 'bad tool name!' on 'suspicious-srv' has an overly short description (2 chars < 10).

Result: FAIL (findings >= high)
```

---

## Why This Beats "Just Reading Your Logs"

| Problem                                | Client Logs                                     | `mcp-doctor`                                                                            |
| -------------------------------------- | ----------------------------------------------- | --------------------------------------------------------------------------------------- |
| **Hidden context bloat**               | Logs rarely show per-tool schema token cost     | Ranks servers & tools by estimated token footprint + `%` of context window              |
| **Tool poisoning / invisible Unicode** | Clients silently pass descriptions to the model | Flags zero-width/tag chars, prompt overrides, shadow phrases, and exfil parameters      |
| **Rug-pull detection**                 | No hash history of tool definitions             | `.mcp-doctor.lock.json` tracks deterministic SHA-256 hashes per tool                    |
| **Broken JSON Schemas / stdout noise** | Client just shows fewer tools or hangs          | Validates schemas with Ajv, catches non-JSON stdout framing errors, classifies timeouts |
| **CI/CD & Code Scanning**              | Local logs only                                 | Outputs SARIF 2.1.0, versioned JSON, Markdown, and CSP-hardened HTML                    |

---

## Supported Clients & Auto-Discovery

| Client             | Paths Checked                                                                                                                                                                       | Format Notes                              |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| **Claude Desktop** | macOS `~/Library/Application Support/Claude/claude_desktop_config.json`, Windows `%APPDATA%\Claude\claude_desktop_config.json`, Linux `~/.config/Claude/claude_desktop_config.json` | `mcpServers`                              |
| **Claude Code**    | `~/.claude.json` (user & `projects.*.mcpServers`) + `.mcp.json` from `cwd` up to git root                                                                                           | `mcpServers`                              |
| **Cursor**         | `~/.cursor/mcp.json` + `.cursor/mcp.json` from `cwd` up to git root                                                                                                                 | `mcpServers` (JSONC)                      |
| **VS Code**        | User `Code/User/mcp.json` + `.vscode/mcp.json`                                                                                                                                      | `servers` + `inputs` (JSONC)              |
| **Windsurf**       | `~/.codeium/windsurf/mcp_config.json`                                                                                                                                               | `mcpServers`, `serverUrl` & `url` (JSONC) |

Symlinked config files are deduplicated; malformed configs are reported via `MCPD-CFG-001` with file, line, and column without crashing.

---

## Command Reference

```text
mcp-doctor [command] [options]
```

### Commands

| Command            | Description                                                                                       |
| ------------------ | ------------------------------------------------------------------------------------------------- |
| `scan` _(default)_ | Discover configs and analyze statically (zero code execution). Supports `--from-snapshot <file>`. |
| `probe`            | Opt-in live handshake + `tools/list`, `resources/list`, `prompts/list`.                           |
| `lint <target>`    | Lint a single config server name, command string, or URL (`--probe` optional).                    |
| `baseline`         | Write/update `.mcp-doctor.lock.json` from live probe or `--from-snapshot <file>`.                 |
| `init`             | Create a starter `.mcp-doctor.json` (`--force` to overwrite).                                     |
| `rules`            | List all 29 rules (`--format json` supported).                                                    |
| `explain <ruleId>` | Show rationale, bad/good examples, limitations, and remediation for a rule.                       |

### Global Options

- `--client <name>`: `claude-desktop | claude-code | cursor | vscode | windsurf | all` (default: `all`)
- `--config <path>`: Scan an explicit config file (repeatable)
- `--doctor-config <path>`: Explicit `.mcp-doctor.json` file
- `--format <fmt>`: `terminal | json | sarif | html | markdown` (default: `terminal`)
- `--output <file>`: Write report to file
- `--fail-on <severity>`: `info | low | medium | high | critical` (default: `high`)
- `--ignore <ruleId>`: Ignore a rule ID (repeatable)
- `--tokenizer <mode>`: `heuristic` (default, ~±15–20% margin) or `tiktoken` (optional `js-tiktoken`)
- `--context-window <tokens>`: Context window size for percentage calculation (default: `200000`)
- `--lockfile <path>`: Baseline lockfile path (default: `.mcp-doctor.lock.json`)
- `--no-color`, `--quiet`, `--verbose`, `--version`, `--help`

### `probe`-Only Options

- `--timeout <ms>` (default: `10000`)
- `--yes` (required in non-interactive CI)
- `--only <serverName>`
- `--env-allowlist <VAR1,VAR2>`
- `--inherit-env` (unsafe; forwards full parent env with a warning)
- `--allow-insecure` (allow plaintext `http://` on non-localhost URLs)

### Exit Codes

| Code | Meaning                                               |
| ---- | ----------------------------------------------------- |
| `0`  | Success (no findings at or above `--fail-on`)         |
| `1`  | Findings met or exceeded `--fail-on`                  |
| `2`  | Usage, configuration, confirmation, or internal error |
| `3`  | Nothing found to scan or probe                        |

---

## Rules Summary

Full documentation with examples and heuristic limitations is in [`docs/RULES.md`](docs/RULES.md).

- **Context (`MCPD-CTX-001`..`005`)**: Per-server token budget, global token budget, oversized single tool, near-duplicate tools across servers, excessive tool count.
- **Security (`MCPD-SEC-001`..`012`)**: Invisible/tag Unicode characters, prompt-injection directives, sensitive-path exfiltration directives, cross-server tool shadowing, rug-pull lockfile drift, unpinned packages/containers, hardcoded secrets, plaintext HTTP/disabled TLS, risky launch patterns (`curl | sh`, `sudo`, temp paths), broad filesystem/shell surface, lethal-trifecta risk combination, hidden exfiltration parameters.
- **Health & Protocol (`MCPD-HLT-001`..`010`, `MCPD-CFG-001`..`002`)**: Startup failure classification, handshake timeout, unsupported protocol version, pagination loops, Ajv JSON Schema validation, missing/short descriptions, slow startup/listing, non-protocol stdout noise, HTTP 401/403 auth-required notice, invalid tool names, malformed config line/col, duplicate server names.

---

## CI / GitHub Actions Usage

Use the bundled composite action to scan configs, post a Markdown job summary, and upload SARIF 2.1.0 to GitHub Code Scanning:

```yaml
name: MCP Doctor
on: [push, pull_request]

permissions:
  contents: read
  security-events: write

jobs:
  mcp-doctor:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: gogofady/mcp-doctor@v0.1.0
        with:
          config: .mcp.json
          fail-on: high
          upload-sarif: "true"
```

For offline CI analysis of live tool schemas without executing MCP servers in CI, generate a snapshot locally (`mcp-doctor probe --yes --format json --output .mcp-snapshot.json`, redacted automatically) and run `mcp-doctor scan --from-snapshot .mcp-snapshot.json` in CI.

---

## Configuration (`.mcp-doctor.json`)

Run `mcp-doctor init` or add a `"mcp-doctor"` key in `package.json`. Full schema: [`schemas/mcp-doctor.config.schema.json`](schemas/mcp-doctor.config.schema.json).

```json
{
  "$schema": "https://unpkg.com/@gogofady/mcp-doctor/schemas/mcp-doctor.config.schema.json",
  "contextWindow": 200000,
  "budgets": {
    "maxTokensPerServer": 4000,
    "maxTotalTokens": 15000,
    "maxTokensPerTool": 1000,
    "maxToolsPerServer": 25
  },
  "servers": {
    "trusted-local": {
      "allowedUnpinned": true
    }
  }
}
```

---

## Security Model & Limitations

1. **Zero execution by default**: `scan` and `lint` (without `--probe`) only parse configuration files and never spawn processes or connect to remote servers.
2. **Isolated probing**: `probe` prints exact commands before running, refuses non-TTY execution without `--yes`, strips the parent environment down to a minimal safe baseline, kills the entire process tree on timeout/exit, and refuses non-localhost plaintext `http://` unless `--allow-insecure` is passed.
3. **Hostile server text**: Tool names, descriptions, and stderr snippets are stripped of terminal escape sequences before terminal rendering and HTML-escaped in self-contained CSP-protected HTML reports.
4. **Secret redaction**: API keys, bearer tokens, URL credentials, and high-entropy values in `env`, `headers`, `args`, `stderr`, and `evidence` are replaced with `***REDACTED***` across every output format.
5. **Heuristics, not proof**: Security rules are pattern/entropy heuristics and token counts are estimates (~±15–20% for the default heuristic). Zero findings never proves an MCP server is safe.

---

## FAQ

**Does `mcp-doctor scan` execute my MCP servers?**  
No. `scan` is 100% static and read-only. Only `probe` (or `lint --probe` / live `baseline`) starts servers or connects to URLs, and only after explicit confirmation or `--yes`.

**Are token counts exact?**  
No. Client prompt framing varies and Claude uses a proprietary tokenizer. Both `heuristic` (default) and optional `tiktoken` modes clearly label counts as estimates.

**Why does `mcp-doctor` publish under `@gogofady/mcp-doctor` on npm?**  
The unscoped `mcp-doctor` and `mcp-doctor-cli` package names were already registered on npm, so we publish cleanly as `@gogofady/mcp-doctor` while keeping the `mcp-doctor` binary name. See [`docs/DECISIONS.md`](docs/DECISIONS.md).
