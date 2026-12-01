# Security Policy

## Reporting a Vulnerability

Please **do not** report security vulnerabilities through public GitHub issues.

Use **GitHub Private Vulnerability Reporting (Security Advisories)** on this repository:

`https://github.com/gogofady/mcp-doctor/security/advisories/new`

Include:

- Description of the vulnerability (e.g. secret leakage, terminal escape bypass, HTML XSS, command execution during static `scan`, or process-tree leak).
- Minimal reproduction steps or payload.
- `mcp-doctor` version and Node.js / OS version.

We will acknowledge reports within 72 hours and coordinate a fix before public disclosure.

## Security Model

- `mcp-doctor scan` never executes commands or connects to URLs from discovered configs.
- `mcp-doctor probe` executes configured server commands only on explicit opt-in (interactive confirmation or `--yes`), using a minimal environment by default.
- Untrusted server-supplied tool metadata is treated as hostile input and sanitized before terminal or HTML rendering.
