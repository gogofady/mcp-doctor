import path from "node:path";
import { getHomeDir } from "../util/paths.js";
import type { CandidateConfigFile } from "./claude-desktop.js";

/**
 * Returns Windsurf global configuration path (~/.codeium/windsurf/mcp_config.json).
 */
export function getWindsurfCandidates(): CandidateConfigFile[] {
  return [
    {
      path: path.join(getHomeDir(), ".codeium", "windsurf", "mcp_config.json"),
      allowComments: true,
      allowTrailingCommas: true,
      preferredKey: "mcpServers",
    },
  ];
}
