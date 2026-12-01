import type { McpToolInfo, TokenizerMode } from "../types.js";

export interface TokenEstimateResult {
  tokens: number;
  chars: number;
}

export interface TokenEstimator {
  readonly mode: TokenizerMode;
  readonly marginOfErrorNote: string;
  estimateText(text: string): TokenEstimateResult;
  estimateTool(tool: McpToolInfo): TokenEstimateResult;
}

const TOOL_FRAMING_OVERHEAD_TOKENS = 16;

/**
 * Serializes a tool definition the way MCP clients present tools in model context.
 */
export function serializeToolForContext(tool: McpToolInfo): string {
  const payload = {
    name: tool.name,
    description: tool.description ?? "",
    inputSchema: tool.inputSchema ?? { type: "object", properties: {} },
  };
  return JSON.stringify(payload);
}

/**
 * Fast heuristic estimator calibrated for JSON tool schemas (~±15–20% vs BPE tokenizers).
 */
export function estimateHeuristicTokens(text: string): number {
  if (text.length === 0) {
    return 0;
  }
  // JSON punctuation/quotes/braces tokenize slightly denser than English prose (~3.7 chars/token).
  const jsonPunctuationCount = (text.match(/[{}[\]":,]/g) ?? []).length;
  const nonPunctChars = text.length - jsonPunctuationCount;
  const raw = nonPunctChars / 3.9 + jsonPunctuationCount * 0.42;
  return Math.max(1, Math.ceil(raw));
}

export class HeuristicTokenEstimator implements TokenEstimator {
  readonly mode: TokenizerMode = "heuristic";
  readonly marginOfErrorNote =
    "All token counts are heuristic estimates (~±15–20% margin of error). Real counts vary by model and client serialization.";

  estimateText(text: string): TokenEstimateResult {
    return {
      tokens: estimateHeuristicTokens(text),
      chars: text.length,
    };
  }

  estimateTool(tool: McpToolInfo): TokenEstimateResult {
    const serialized = serializeToolForContext(tool);
    return {
      tokens: estimateHeuristicTokens(serialized) + TOOL_FRAMING_OVERHEAD_TOKENS,
      chars: serialized.length,
    };
  }
}

interface TiktokenEncoder {
  encode(text: string): Uint32Array | number[];
}

export class TiktokenTokenEstimator implements TokenEstimator {
  readonly mode: TokenizerMode = "tiktoken";
  readonly marginOfErrorNote =
    "Token counts use cl100k_base BPE approximation (estimates only; Claude uses a proprietary tokenizer and clients add framing).";
  private readonly encoder: TiktokenEncoder;

  constructor(encoder: TiktokenEncoder) {
    this.encoder = encoder;
  }

  estimateText(text: string): TokenEstimateResult {
    if (text.length === 0) {
      return { tokens: 0, chars: 0 };
    }
    return {
      tokens: this.encoder.encode(text).length,
      chars: text.length,
    };
  }

  estimateTool(tool: McpToolInfo): TokenEstimateResult {
    const serialized = serializeToolForContext(tool);
    return {
      tokens: this.encoder.encode(serialized).length + TOOL_FRAMING_OVERHEAD_TOKENS,
      chars: serialized.length,
    };
  }
}

/**
 * Instantiates the requested token estimator, optionally loading js-tiktoken when mode is "tiktoken".
 */
export async function createTokenEstimator(
  mode: TokenizerMode = "heuristic",
): Promise<{ estimator: TokenEstimator; fallbackWarning?: string | undefined }> {
  if (mode === "tiktoken") {
    try {
      const tiktoken = await import("js-tiktoken");
      const enc = tiktoken.getEncoding("cl100k_base");
      return { estimator: new TiktokenTokenEstimator(enc) };
    } catch {
      return {
        estimator: new HeuristicTokenEstimator(),
        fallbackWarning:
          "Optional dependency 'js-tiktoken' is not available; falling back to heuristic token estimation.",
      };
    }
  }
  return { estimator: new HeuristicTokenEstimator() };
}
