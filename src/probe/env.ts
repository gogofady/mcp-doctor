import { getDefaultEnvironment } from "@modelcontextprotocol/sdk/client/stdio.js";

const EXTRA_WINDOWS_SAFE_VARS = ["COMSPEC", "PATHEXT", "TMP", "TEMP", "SystemRoot"] as const;
const EXTRA_POSIX_SAFE_VARS = ["TMPDIR", "LANG", "LC_ALL"] as const;

export interface BuildEnvResult {
  env: Record<string, string>;
  inheritedFullEnv: boolean;
}

function interpolateAllowlisted(
  value: string,
  allowlistSet: Set<string>,
  sourceEnv: NodeJS.ProcessEnv,
): string {
  return value.replace(
    /\$\{(?:env:)?([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g,
    (full, name: string, fallback: string | undefined) => {
      if (allowlistSet.has(name)) {
        const val = sourceEnv[name];
        if (val !== undefined) {
          return val;
        }
      }
      return fallback ?? full;
    },
  );
}

/**
 * Constructs a minimal execution environment for stdio probing.
 * Never inherits the full parent environment unless `inheritEnv` is explicitly true.
 */
export function buildMinimalProbeEnv(options: {
  serverEnv?: Record<string, string> | undefined;
  envAllowlist?: string[] | undefined;
  inheritEnv?: boolean | undefined;
  parentEnv?: NodeJS.ProcessEnv | undefined;
}): BuildEnvResult {
  const parentEnv = options.parentEnv ?? process.env;
  const inheritEnv = options.inheritEnv === true;
  const allowlist = options.envAllowlist ?? [];
  const allowlistSet = new Set(allowlist);

  const env: Record<string, string> = {};

  if (inheritEnv) {
    for (const [k, v] of Object.entries(parentEnv)) {
      if (v !== undefined && !v.startsWith("()")) {
        env[k] = v;
        allowlistSet.add(k);
      }
    }
  } else {
    Object.assign(env, getDefaultEnvironment());
    const extraVars =
      process.platform === "win32" ? EXTRA_WINDOWS_SAFE_VARS : EXTRA_POSIX_SAFE_VARS;
    for (const key of extraVars) {
      const val = parentEnv[key];
      if (val !== undefined && !val.startsWith("()")) {
        env[key] = val;
      }
    }
    for (const key of allowlist) {
      const val = parentEnv[key];
      if (val !== undefined && !val.startsWith("()")) {
        env[key] = val;
      }
    }
  }

  if (options.serverEnv) {
    for (const [k, v] of Object.entries(options.serverEnv)) {
      env[k] = interpolateAllowlisted(v, allowlistSet, parentEnv);
    }
  }

  return { env, inheritedFullEnv: inheritEnv };
}
