# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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
