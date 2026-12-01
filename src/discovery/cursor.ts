import path from "node:path";
import { findGitRoot, getHomeDir, getSearchAncestors } from "../util/paths.js";
import type { CandidateConfigFile } from "./claude-desktop.js";

/**
 * Returns Cursor global (~/.cursor/mcp.json) and project-level (.cursor/mcp.json) paths.
 */
export function getCursorCandidates(cwd: string): CandidateConfigFile[] {
  const candidates: CandidateConfigFile[] = [
    {
      path: path.join(getHomeDir(), ".cursor", "mcp.json"),
      allowComments: true,
      allowTrailingCommas: true,
      preferredKey: "mcpServers",
    },
  ];

  const gitRoot = findGitRoot(cwd);
  const dirs = gitRoot ? getSearchAncestors(cwd, gitRoot) : [path.resolve(cwd)];
  for (const dir of dirs) {
    candidates.push({
      path: path.join(dir, ".cursor", "mcp.json"),
      allowComments: true,
      allowTrailingCommas: true,
      preferredKey: "mcpServers",
    });
  }

  return candidates;
}
