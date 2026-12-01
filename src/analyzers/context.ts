import { sanitizeTerminalText } from "../util/sanitize.js";
import type { Finding } from "../types.js";
import { makeDocsUrl, type AnalysisContext, type RegisteredRule } from "./types.js";

function tokenizeWords(text: string): Set<string> {
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter((w) => w.length > 2);
  return new Set(words);
}

function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) {
    return 0;
  }
  let intersection = 0;
  for (const item of a) {
    if (b.has(item)) {
      intersection++;
    }
  }
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

export const CONTEXT_RULES: RegisteredRule[] = [
  {
    meta: {
      id: "MCPD-CTX-001",
      title: "Server exceeds per-server token budget",
      category: "context",
      defaultSeverity: "medium",
      defaultConfidence: "high",
      description:
        "A single MCP server's tool definitions consume more estimated tokens than the configured per-server budget.",
      rationale:
        "Every enabled MCP server injects all of its tool schemas into the model context on every turn. One bloated server silently degrades reasoning quality and increases cost.",
      remediation:
        "Disable unused servers, enable only needed tool subsets, or shorten verbose tool descriptions and schema examples.",
      exampleBad:
        "A server exposing 35 tools totaling 7,800 estimated tokens when budget is 4,000.",
      exampleGood: "Scoped toolset under 4,000 estimated tokens.",
      limitations:
        "Token counts are estimates; exact context cost depends on the client's prompt framing and model tokenizer.",
      docsUrl: makeDocsUrl("MCPD-CTX-001"),
    },
    evaluate(ctx: AnalysisContext): Finding[] {
      if (!ctx.footprint.liveDataAvailable) {
        return [];
      }
      const findings: Finding[] = [];
      for (const srvSummary of ctx.footprint.servers) {
        const srvPolicy = ctx.config.servers[srvSummary.serverName];
        const limit = srvPolicy?.maxTokens ?? ctx.config.budgets.maxTokensPerServer;
        if (srvSummary.estimatedTokens > limit) {
          const disc = ctx.discovery.servers.find((s) => s.id === srvSummary.serverId);
          findings.push({
            ruleId: "MCPD-CTX-001",
            severity: "medium",
            confidence: "high",
            category: "context",
            server: srvSummary.serverName,
            client: srvSummary.client,
            location: {
              file: disc?.sourceFile,
              jsonPath: disc?.jsonPath,
            },
            message: `Server '${srvSummary.serverName}' uses ~${srvSummary.estimatedTokens} estimated tokens (${srvSummary.percentOfContextWindow}% of window), exceeding budget of ${limit}.`,
            evidence: `${srvSummary.toolCount} tools; largest: ${sanitizeTerminalText(srvSummary.largestTool?.name ?? "n/a", 60)} (~${srvSummary.largestTool?.tokens ?? 0} est. tokens)`,
            remediation: `Reduce tools or trim descriptions for '${srvSummary.serverName}', or raise servers.${srvSummary.serverName}.maxTokens in .mcp-doctor.json.`,
            docs: makeDocsUrl("MCPD-CTX-001"),
          });
        }
      }
      return findings;
    },
  },
  {
    meta: {
      id: "MCPD-CTX-002",
      title: "Total tool context exceeds global budget",
      category: "context",
      defaultSeverity: "high",
      defaultConfidence: "high",
      description:
        "Combined estimated tokens across all active MCP servers exceed the global token budget.",
      rationale:
        "Connecting many MCP servers simultaneously can consume 10–30%+ of the context window before the user sends a single message.",
      remediation:
        "Disable rarely used servers in client settings, split global vs project-specific configs, and prune high-cost tools.",
      exampleBad: "12 active servers injecting 28,000 estimated tokens (budget 15,000).",
      exampleGood: "Curated active servers under 15,000 estimated tokens.",
      limitations:
        "Applies only when live probe or snapshot tool data is available; static config scans cannot measure unseen tool schemas.",
      docsUrl: makeDocsUrl("MCPD-CTX-002"),
    },
    evaluate(ctx: AnalysisContext): Finding[] {
      if (!ctx.footprint.liveDataAvailable) {
        return [];
      }
      const limit = ctx.config.budgets.maxTotalTokens;
      if (ctx.footprint.totalEstimatedTokens <= limit) {
        return [];
      }
      const top = ctx.footprint.servers.slice(0, 3);
      const topSummary = top
        .map((s) => `${sanitizeTerminalText(s.serverName, 40)} (~${s.estimatedTokens})`)
        .join(", ");
      return [
        {
          ruleId: "MCPD-CTX-002",
          severity: "high",
          confidence: "high",
          category: "context",
          location: {},
          message: `Total MCP tool context is ~${ctx.footprint.totalEstimatedTokens} estimated tokens (${ctx.footprint.percentOfContextWindow}% of ${ctx.footprint.contextWindow} window), exceeding global budget of ${limit}.`,
          evidence: `Top offenders: ${topSummary}`,
          remediation:
            "Disable unused servers or move project-specific servers out of global configs into project .mcp.json.",
          docs: makeDocsUrl("MCPD-CTX-002"),
        },
      ];
    },
  },
  {
    meta: {
      id: "MCPD-CTX-003",
      title: "Single tool definition is unusually large",
      category: "context",
      defaultSeverity: "low",
      defaultConfidence: "high",
      description: "An individual tool definition exceeds the per-tool estimated token threshold.",
      rationale:
        "Overly verbose descriptions, huge enum lists, or deeply nested schemas inflate every conversation turn and make tool selection harder for the model.",
      remediation:
        "Shorten the tool description, move exhaustive reference docs to MCP resources, or simplify redundant schema properties.",
      exampleBad:
        "A single tool with a 3,500-character essay and 40 enum descriptions (~1,400 est. tokens).",
      exampleGood: "Concise tool description and clean input schema under 1,000 est. tokens.",
      limitations:
        "Some complex APIs legitimately need large schemas; adjust budgets.maxTokensPerTool if expected.",
      docsUrl: makeDocsUrl("MCPD-CTX-003"),
    },
    evaluate(ctx: AnalysisContext): Finding[] {
      if (!ctx.footprint.liveDataAvailable) {
        return [];
      }
      const limit = ctx.config.budgets.maxTokensPerTool;
      const findings: Finding[] = [];
      for (const srv of ctx.discovery.servers) {
        const estimates = ctx.toolsByServerId.get(srv.id) ?? [];
        for (const est of estimates) {
          if (est.tokens > limit) {
            findings.push({
              ruleId: "MCPD-CTX-003",
              severity: "low",
              confidence: "high",
              category: "context",
              server: srv.name,
              client: srv.client,
              location: {
                file: srv.sourceFile,
                jsonPath: srv.jsonPath,
                tool: est.toolName,
              },
              message: `Tool '${est.toolName}' on '${srv.name}' uses ~${est.tokens} estimated tokens (${est.chars} chars), exceeding threshold of ${limit}.`,
              evidence: `~${est.tokens} est. tokens (${est.chars} serialized chars)`,
              remediation:
                "Trim lengthy prose or move detailed examples into MCP resources/prompts instead of tool schemas.",
              docs: makeDocsUrl("MCPD-CTX-003"),
            });
          }
        }
      }
      return findings;
    },
  },
  {
    meta: {
      id: "MCPD-CTX-004",
      title: "Near-duplicate tools across servers",
      category: "context",
      defaultSeverity: "medium",
      defaultConfidence: "medium",
      description:
        "Two different MCP servers expose tools with highly similar names or descriptions.",
      rationale:
        "Overlapping tools waste context budget and confuse the model about which server should handle a request.",
      remediation:
        "Disable one of the overlapping servers or configure tool filtering so each capability has one clear owner.",
      exampleBad:
        "Both 'fs-a:read_file' and 'fs-b:read_file_contents' describe reading local UTF-8 files.",
      exampleGood: "Distinct non-overlapping toolsets across active servers.",
      limitations:
        "Token-overlap Jaccard similarity may miss semantically identical tools phrased with completely different vocabulary, or flag distinct tools sharing boilerplate phrasing.",
      docsUrl: makeDocsUrl("MCPD-CTX-004"),
    },
    evaluate(ctx: AnalysisContext): Finding[] {
      const okProbes = ctx.probes.filter((p) => p.status === "ok" && p.tools.length > 0);
      if (okProbes.length < 2) {
        return [];
      }
      const threshold = ctx.config.thresholds.duplicateSimilarity;
      const entries: {
        serverId: string;
        serverName: string;
        toolName: string;
        words: Set<string>;
      }[] = [];

      for (const probe of okProbes) {
        for (const tool of probe.tools) {
          const text = `${tool.name.replace(/[_-]+/g, " ")} ${tool.description ?? ""}`;
          entries.push({
            serverId: probe.serverId,
            serverName: probe.serverName,
            toolName: tool.name,
            words: tokenizeWords(text),
          });
        }
      }

      const findings: Finding[] = [];
      const seenPairs = new Set<string>();

      for (let i = 0; i < entries.length; i++) {
        const a = entries[i];
        if (!a) continue;
        for (let j = i + 1; j < entries.length; j++) {
          const b = entries[j];
          if (!b || a.serverId === b.serverId) continue;

          const normA = a.toolName.toLowerCase().replace(/[_-]+/g, "");
          const normB = b.toolName.toLowerCase().replace(/[_-]+/g, "");
          const sim = jaccardSimilarity(a.words, b.words);

          if (normA === normB || sim >= threshold) {
            const pairKey = [`${a.serverName}:${a.toolName}`, `${b.serverName}:${b.toolName}`]
              .sort()
              .join("|");
            if (seenPairs.has(pairKey)) continue;
            seenPairs.add(pairKey);

            findings.push({
              ruleId: "MCPD-CTX-004",
              severity: "medium",
              confidence: normA === normB ? "high" : "medium",
              category: "context",
              server: a.serverName,
              location: { tool: a.toolName },
              message: `Tool '${a.serverName}:${a.toolName}' overlaps with '${b.serverName}:${b.toolName}' (similarity ${Math.round(sim * 100)}%).`,
              evidence: `Pair: ${sanitizeTerminalText(a.serverName, 30)}:${sanitizeTerminalText(a.toolName, 40)} <-> ${sanitizeTerminalText(b.serverName, 30)}:${sanitizeTerminalText(b.toolName, 40)}`,
              remediation:
                "Remove or disable redundant server integrations so each capability is exposed once.",
              docs: makeDocsUrl("MCPD-CTX-004"),
            });
          }
        }
      }
      return findings;
    },
  },
  {
    meta: {
      id: "MCPD-CTX-005",
      title: "Excessive number of tools in one server",
      category: "context",
      defaultSeverity: "medium",
      defaultConfidence: "high",
      description: "An MCP server registers more tools than the configured maximum tool count.",
      rationale:
        "Large tool surfaces inflate context usage and degrade model tool-selection accuracy.",
      remediation:
        "Split monolithic MCP servers into focused role-based servers or enable server-side tool filtering.",
      exampleBad: "A single server exposing 60 granular REST wrapper tools.",
      exampleGood: "Focused server exposing <= 25 coarse-grained tools.",
      limitations:
        "Threshold-based heuristic; adjust budgets.maxToolsPerServer for intentionally broad tool suites.",
      docsUrl: makeDocsUrl("MCPD-CTX-005"),
    },
    evaluate(ctx: AnalysisContext): Finding[] {
      const limit = ctx.config.budgets.maxToolsPerServer;
      const findings: Finding[] = [];
      for (const probe of ctx.probes) {
        if (probe.status === "ok" && probe.tools.length > limit) {
          findings.push({
            ruleId: "MCPD-CTX-005",
            severity: "medium",
            confidence: "high",
            category: "context",
            server: probe.serverName,
            client: probe.client,
            location: { file: probe.sourceFile },
            message: `Server '${probe.serverName}' exposes ${probe.tools.length} tools, exceeding threshold of ${limit}.`,
            evidence: `${probe.tools.length} tools registered`,
            remediation:
              "Consolidate fine-grained tools or enable scoped tool subsets on the server.",
            docs: makeDocsUrl("MCPD-CTX-005"),
          });
        }
      }
      return findings;
    },
  },
];
