# Adding a Rule to `mcp-doctor`

Every rule in `mcp-doctor` is a pure function paired with typed metadata in `src/analyzers/`.

## Steps

1. **Choose the right analyzer file**:
   - `src/analyzers/context.ts` (`MCPD-CTX-*`)
   - `src/analyzers/security.ts` (`MCPD-SEC-*`)
   - `src/analyzers/health.ts` (`MCPD-HLT-*` / `MCPD-CFG-*`)
2. **Add the `RegisteredRule` entry** with:
   - `id`: Next sequential ID (e.g. `MCPD-SEC-013`)
   - `title`, `category`, `defaultSeverity`, `defaultConfidence`
   - `description`, `rationale`, `remediation`, `exampleBad`, `exampleGood`, `limitations`
   - `docsUrl: makeDocsUrl("MCPD-...")`
   - `evaluate(ctx: AnalysisContext): Finding[]` — keep pure and deterministic; sanitize/redact any untrusted server text in `message` and `evidence` using `sanitizeTerminalText` and `redactText`.
3. **Add positive and negative unit tests** in `test/unit/rules.test.ts` (and fixture server coverage in `test/integration/probe.test.ts` if the rule applies to live probes).
4. **Regenerate docs and schemas**:
   ```bash
   npm run docs:generate
   ```
   CI runs `npm run docs:check` and fails if `docs/RULES.md` is out of sync with `src/analyzers/registry.ts`.
5. **Run all quality gates**:
   ```bash
   npm run typecheck && npm run lint && npm run format:check && npm test && npm run build
   ```
