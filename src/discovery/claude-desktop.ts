import path from "node:path";
import { getAppDataDir, getHomeDir } from "../util/paths.js";

export interface CandidateConfigFile {
  path: string;
  allowComments: boolean;
  allowTrailingCommas: boolean;
  preferredKey: "mcpServers" | "servers" | "auto";
}

/**
 * Returns standard Claude Desktop configuration paths across Windows, macOS, and Linux.
 */
export function getClaudeDesktopCandidates(platform = process.platform): CandidateConfigFile[] {
  let configPath: string;
  if (platform === "win32") {
    configPath = path.join(getAppDataDir(), "Claude", "claude_desktop_config.json");
  } else if (platform === "darwin") {
    configPath = path.join(
      getHomeDir(),
      "Library",
      "Application Support",
      "Claude",
      "claude_desktop_config.json",
    );
  } else {
    configPath = path.join(getAppDataDir(), "Claude", "claude_desktop_config.json");
  }

  return [
    {
      path: configPath,
      allowComments: false,
      allowTrailingCommas: false,
      preferredKey: "mcpServers",
    },
  ];
}
