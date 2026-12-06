# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.1] - 2026-12-06

### Fixed

- Replace ANSI escape regex in `src/util/sanitize.ts` with a linear-time $O(n)$ parser to resolve CodeQL polynomial ReDoS alert (`js/polynomial-redos`).
- Escape backslashes before pipes in Markdown table cells (`src/report/markdown.ts`) to resolve CodeQL incomplete string escaping alert.
- Invoke `node` / `npm-cli.js` directly without `ComSpec` / `cmd.exe /c` shell interpolation in `scripts/verify-pack.ts` to resolve CodeQL environment shell command alert.
- Add `branding` (`icon: shield`, `color: blue`) and update SARIF upload action (`v4`) in `action.yml` for GitHub Marketplace compatibility.

### Changed

- Update GitHub Actions workflows (`actions/checkout@v7`, `actions/setup-node@v7`, `actions/dependency-review-action@v5`, `github/codeql-action@v4`) and configure Dependabot ignore rules for incompatible major tooling bumps.
- Commit `package-lock.json` and local SARIF 2.1.0 test schema for deterministic CI builds.

## [0.1.0] - 2026-12-01

### Added

- Multi-client auto-discovery for Claude Desktop, Claude Code (`~/.claude.json` + `.mcp.json`), Cursor, VS Code (`.vscode/mcp.json` + `servers`/`inputs` JSONC), and Windsurf (`serverUrl` + `url`), with symlink deduplication and line/column parse error reporting.
- Static config security & hygiene analysis (`scan` zero-execution default and `lint <target>`).
- Opt-in live MCP probing (`probe`) using `@modelcontextprotocol/sdk` over `stdio`, `StreamableHTTP`, and legacy `SSE` with minimal safe environments, interactive confirmation/`--yes`, timeouts, and cross-platform process-tree cleanup.
- Context-window token footprint analyzer with pluggable `heuristic` and optional `tiktoken` (`js-tiktoken`) estimators, per-server/global budgets, and measured optimization suggestions.
- Deterministic SHA-256 rug-pull baseline lockfile (`.mcp-doctor.lock.json`) via `baseline` and `MCPD-SEC-005`.
- 29 documented rules across context (`MCPD-CTX-001..005`), security (`MCPD-SEC-001..012`), health (`MCPD-HLT-001..010`), and config (`MCPD-CFG-001..002`).
- Five output formats: `terminal`, `json` (`schemaVersion: "1.0.0"`), `sarif` (2.1.0), self-contained CSP-hardened `html`, and `markdown`, with secret redaction and ANSI/HTML sanitization everywhere.
- Reusable GitHub composite Action (`action.yml`) and CI/CodeQL/release workflows.
