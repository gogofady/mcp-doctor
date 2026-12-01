# Contributing to `mcp-doctor`

Thank you for helping make MCP setups safer, faster, and leaner!

## Development Setup

Requirements: Node.js >= 20 and npm.

```bash
npm install
npm run typecheck
npm test
```

## Quality Gates

Before opening a pull request, ensure every check passes:

```bash
npm run typecheck
npm run lint
npm run format:check
npm run docs:check
npm test
npm run build
```

## Adding or Modifying Rules

See [docs/ADDING_A_RULE.md](docs/ADDING_A_RULE.md). Remember to run `npm run docs:generate` if you change rule metadata or configuration/report schemas.

## Commit Style

We use [Conventional Commits](https://www.conventionalcommits.org/): `feat:`, `fix:`, `test:`, `docs:`, `chore:`, `ci:`.
