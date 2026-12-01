import type {
  ContextRecommendation,
  DiscoveredServer,
  ServerProbeResult,
  ServerTokenSummary,
  TokenFootprintReport,
  ToolTokenEstimate,
} from "../types.js";
import type { TokenEstimator } from "./estimator.js";

export interface FootprintInput {
  servers: DiscoveredServer[];
  probes: ServerProbeResult[];
  estimator: TokenEstimator;
  contextWindow: number;
}

function roundPct(tokens: number, windowSize: number): number {
  if (windowSize <= 0) {
    return 0;
  }
  return Math.round((tokens / windowSize) * 10000) / 100;
}

/**
 * Computes per-tool, per-server, and overall estimated context-window footprint.
 * In static mode (no probe/snapshot tool data), does not fabricate token numbers.
 */
export function buildTokenFootprint(input: FootprintInput): {
  footprint: TokenFootprintReport;
  toolsByServerId: Map<string, ToolTokenEstimate[]>;
} {
  const { servers, probes, estimator, contextWindow } = input;
  const probeById = new Map<string, ServerProbeResult>();
  for (const probe of probes) {
    probeById.set(probe.serverId, probe);
  }

  const liveDataAvailable = probes.some(
    (p) => p.status === "ok" && (p.tools.length > 0 || p.protocolVersion !== undefined),
  );

  const serverSummaries: ServerTokenSummary[] = [];
  const allToolEstimates: ToolTokenEstimate[] = [];
  const toolsByServerId = new Map<string, ToolTokenEstimate[]>();

  for (const srv of servers) {
    const probe = probeById.get(srv.id);
    const tools = probe?.tools ?? [];
    const perServerTools: ToolTokenEstimate[] = [];
    let serverTokens = 0;
    let largestTool: { name: string; tokens: number } | undefined;

    for (const tool of tools) {
      const est = estimator.estimateTool(tool);
      const item: ToolTokenEstimate = {
        serverId: srv.id,
        serverName: srv.name,
        toolName: tool.name,
        tokens: est.tokens,
        chars: est.chars,
      };
      perServerTools.push(item);
      allToolEstimates.push(item);
      serverTokens += est.tokens;
      if (!largestTool || est.tokens > largestTool.tokens) {
        largestTool = { name: tool.name, tokens: est.tokens };
      }
    }

    toolsByServerId.set(srv.id, perServerTools);
    serverSummaries.push({
      serverId: srv.id,
      serverName: srv.name,
      client: srv.client,
      toolCount: tools.length,
      estimatedTokens: serverTokens,
      percentOfContextWindow: roundPct(serverTokens, contextWindow),
      largestTool,
    });
  }

  serverSummaries.sort((a, b) => b.estimatedTokens - a.estimatedTokens);
  allToolEstimates.sort((a, b) => b.tokens - a.tokens);

  const totalEstimatedTokens = serverSummaries.reduce((sum, s) => sum + s.estimatedTokens, 0);
  const topTools = allToolEstimates.slice(0, 15);
  const recommendations: ContextRecommendation[] = [];

  if (liveDataAvailable) {
    for (const srv of serverSummaries.slice(0, 3)) {
      if (srv.estimatedTokens >= 2000) {
        recommendations.push({
          serverName: srv.serverName,
          message: `Disable or scope '${srv.serverName}' when idle to save ~${srv.estimatedTokens} estimated tokens (${srv.percentOfContextWindow}% of ${contextWindow.toLocaleString("en-US")} window) across ${srv.toolCount} tools.`,
          potentialTokenSavings: srv.estimatedTokens,
        });
      }
    }
    for (const tool of topTools.slice(0, 3)) {
      if (tool.tokens >= 600) {
        const trimSavings = Math.round(tool.tokens * 0.4);
        recommendations.push({
          serverName: tool.serverName,
          message: `Trim verbose description/schema on '${tool.serverName}:${tool.toolName}' (~${tool.tokens} est. tokens); compacting could save ~${trimSavings} est. tokens.`,
          potentialTokenSavings: trimSavings,
        });
      }
    }
  }

  return {
    footprint: {
      isEstimate: true,
      tokenizer: estimator.mode,
      marginOfErrorNote: estimator.marginOfErrorNote,
      contextWindow,
      totalEstimatedTokens,
      percentOfContextWindow: roundPct(totalEstimatedTokens, contextWindow),
      liveDataAvailable,
      servers: serverSummaries,
      topTools,
      recommendations,
    },
    toolsByServerId,
  };
}
