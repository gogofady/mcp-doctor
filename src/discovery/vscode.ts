import path from "node:path";
import { findGitRoot, getAppDataDir, getHomeDir, getSearchAncestors } from "../util/paths.js";
import type { CandidateConfigFile } from "./claude-desktop.js";

/**
 * Returns VS Code user-level mcp.json and workspace .vscode/mcp.json paths.
 */
export function getVscodeCandidates(
  cwd: string,
  platform = process.platform,
): CandidateConfigFile[] {
  let userConfigPath: string;
  if (platform === "win32") {
    userConfigPath = path.join(getAppDataDir(), "Code", "User", "mcp.json");
  } else if (platform === "darwin") {
    userConfigPath = path.join(
      getHomeDir(),
      "Library",
      "Application Support",
      "Code",
      "User",
      "mcp.json",
    );
  } else {
    userConfigPath = path.join(getAppDataDir(), "Code", "User", "mcp.json");
  }

  const candidates: CandidateConfigFile[] = [
    {
      path: userConfigPath,
      allowComments: true,
      allowTrailingCommas: true,
      preferredKey: "servers",
    },
  ];

  const gitRoot = findGitRoot(cwd);
  const dirs = gitRoot ? getSearchAncestors(cwd, gitRoot) : [path.resolve(cwd)];
  for (const dir of dirs) {
    candidates.push({
      path: path.join(dir, ".vscode", "mcp.json"),
      allowComments: true,
      allowTrailingCommas: true,
      preferredKey: "servers",
    });
  }

  return candidates;
}
