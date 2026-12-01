import path from "node:path";
import { findGitRoot, getHomeDir, getSearchAncestors } from "../util/paths.js";
import type { CandidateConfigFile } from "./claude-desktop.js";

/**
 * Returns Claude Code user-scope (~/.claude.json) and project-scope (.mcp.json up to git root) paths.
 */
export function getClaudeCodeCandidates(cwd: string): CandidateConfigFile[] {
  const candidates: CandidateConfigFile[] = [
    {
      path: path.join(getHomeDir(), ".claude.json"),
      allowComments: false,
      allowTrailingCommas: false,
      preferredKey: "mcpServers",
    },
  ];

  const gitRoot = findGitRoot(cwd);
  const dirs = gitRoot ? getSearchAncestors(cwd, gitRoot) : [path.resolve(cwd)];
  for (const dir of dirs) {
    candidates.push({
      path: path.join(dir, ".mcp.json"),
      allowComments: false,
      allowTrailingCommas: false,
      preferredKey: "mcpServers",
    });
  }

  return candidates;
}
