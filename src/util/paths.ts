import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export function getHomeDir(): string {
  return process.env.HOME ?? process.env.USERPROFILE ?? os.homedir();
}

export function getAppDataDir(): string {
  if (process.platform === "win32") {
    return process.env.APPDATA ?? path.join(getHomeDir(), "AppData", "Roaming");
  }
  if (process.platform === "darwin") {
    return path.join(getHomeDir(), "Library", "Application Support");
  }
  return process.env.XDG_CONFIG_HOME ?? path.join(getHomeDir(), ".config");
}

/**
 * Resolves symlinks if possible, otherwise returns path.resolve(targetPath).
 */
export function realPathOrSelf(targetPath: string): string {
  const resolved = path.resolve(targetPath);
  try {
    return fs.realpathSync.native(resolved);
  } catch {
    return resolved;
  }
}

/**
 * Walks up from startDir looking for a .git directory or file; returns undefined if none found.
 */
export function findGitRoot(startDir: string): string | undefined {
  let current = path.resolve(startDir);
  for (;;) {
    if (fs.existsSync(path.join(current, ".git"))) {
      return current;
    }
    const parent = path.dirname(current);
    if (parent === current) {
      return undefined;
    }
    current = parent;
  }
}

/**
 * Collects ancestor directories from startDir up to stopDir (inclusive) or filesystem root.
 */
export function getSearchAncestors(startDir: string, stopDir?: string): string[] {
  const dirs: string[] = [];
  let current = path.resolve(startDir);
  const resolvedStop = stopDir ? path.resolve(stopDir) : undefined;

  for (;;) {
    dirs.push(current);
    if (resolvedStop && current === resolvedStop) {
      break;
    }
    const parent = path.dirname(current);
    if (parent === current) {
      break;
    }
    current = parent;
  }
  return dirs;
}
