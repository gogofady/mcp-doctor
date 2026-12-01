export const REDACTED = "***REDACTED***";

const SECRET_KEY_RE =
  /(?:^|[_-])(?:key|secret|token|password|passwd|pwd|auth|credential|api[-_]?key|private[-_]?key|access[-_]?key|client[-_]?secret|bearer|jwt|session|cookie|dsn|connection[-_]?string|database[-_]?url|webhook[-_]?url|signing[-_]?key|pat)(?:$|[_-])/i;

const KNOWN_SECRET_PREFIXES: readonly { name: string; re: RegExp }[] = [
  { name: "anthropic-key", re: /\bsk-ant-[A-Za-z0-9_-]{12,}/g },
  { name: "openai-key", re: /\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{16,}/g },
  { name: "github-token", re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}/g },
  { name: "github-pat", re: /\bgithub_pat_[A-Za-z0-9_]{20,}/g },
  { name: "aws-access-key", re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  { name: "slack-token", re: /\bxox[baprs]-[A-Za-z0-9-]{10,}/g },
  { name: "google-api-key", re: /\bAIza[0-9A-Za-z_-]{30,}/g },
  { name: "stripe-key", re: /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}/g },
  { name: "huggingface-token", re: /\bhf_[A-Za-z0-9]{20,}/g },
  { name: "npm-token", re: /\bnpm_[A-Za-z0-9]{20,}/g },
  { name: "gitlab-pat", re: /\bglpat-[A-Za-z0-9_-]{16,}/g },
  { name: "jwt", re: /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g },
  {
    name: "private-key-pem",
    re: /-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----[\s\S]*?-----END (?:[A-Z ]+ )?PRIVATE KEY-----/g,
  },
];

const ENV_REFERENCE_RE =
  /^(?:\$\{(?:env:|input:)?[A-Za-z_][A-Za-z0-9_.-]*(?::-[^}]*)?\}|\$[A-Za-z_][A-Za-z0-9_]*|<[A-Z0-9_ -]+>|YOUR_[A-Z0-9_]+(?:_HERE)?)$/i;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PATH_LIKE_RE = /^(?:[A-Za-z]:[\\/]|\/|\.\.?[\\/])/;
const PLACEHOLDER_VALUE_RE =
  /^(?:changeme|example|placeholder|test|dummy|null|none|true|false|\*+)$/i;

/**
 * Calculates Shannon entropy in bits per character.
 */
export function shannonEntropy(value: string): number {
  if (value.length === 0) {
    return 0;
  }
  const counts = new Map<string, number>();
  for (const ch of value) {
    counts.set(ch, (counts.get(ch) ?? 0) + 1);
  }
  let entropy = 0;
  const len = value.length;
  for (const count of counts.values()) {
    const p = count / len;
    entropy -= p * Math.log2(p);
  }
  return entropy;
}

/**
 * Returns true if the value is an environment/input variable reference or benign placeholder.
 */
export function isEnvReference(value: string): boolean {
  const trimmed = value.trim();
  return ENV_REFERENCE_RE.test(trimmed) || PLACEHOLDER_VALUE_RE.test(trimmed);
}

/**
 * Returns true if a config/header/env key name conventionally holds a secret.
 */
export function looksLikeSecretKeyName(key: string): boolean {
  if (/^authorization$/i.test(key.trim())) {
    return true;
  }
  return SECRET_KEY_RE.test(key);
}

/**
 * Detects whether a standalone string value resembles a secret by prefix, URL credentials, or entropy.
 */
export function looksLikeSecretValue(value: string): { match: boolean; kind?: string } {
  const trimmed = value.trim();
  if (trimmed.length === 0 || isEnvReference(trimmed)) {
    return { match: false };
  }

  for (const pattern of KNOWN_SECRET_PREFIXES) {
    pattern.re.lastIndex = 0;
    if (pattern.re.test(trimmed)) {
      return { match: true, kind: pattern.name };
    }
  }

  if (/^(?:Bearer|Basic|Token)\s+\S{8,}$/i.test(trimmed)) {
    const tokenPart = trimmed.replace(/^(?:Bearer|Basic|Token)\s+/i, "");
    if (!isEnvReference(tokenPart)) {
      return { match: true, kind: "auth-header" };
    }
  }

  if (/^[a-z][a-z0-9+.-]*:\/\/[^/\s:@]+:[^/\s@]+@/i.test(trimmed)) {
    return { match: true, kind: "url-credentials" };
  }

  if (
    trimmed.length >= 20 &&
    !/\s/.test(trimmed) &&
    !UUID_RE.test(trimmed) &&
    !PATH_LIKE_RE.test(trimmed) &&
    !/^https?:\/\/[^@]+$/i.test(trimmed) &&
    shannonEntropy(trimmed) >= 3.8
  ) {
    return { match: true, kind: "high-entropy" };
  }

  return { match: false };
}

/**
 * Redacts a config value if it or its key looks secret, preserving variable references like ${TOKEN}.
 */
export function redactConfigValue(key: string, value: string): string {
  if (isEnvReference(value)) {
    return value;
  }
  if (looksLikeSecretKeyName(key) || looksLikeSecretValue(value).match) {
    return REDACTED;
  }
  return value;
}

/**
 * Returns a redacted copy of an env or headers map.
 */
export function redactRecord(
  record: Record<string, string> | undefined,
): Record<string, string> | undefined {
  if (!record) {
    return undefined;
  }
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(record)) {
    out[k] = redactConfigValue(k, v);
  }
  return out;
}

/**
 * Redacts secrets embedded in CLI argument arrays (e.g. `--api-key val`, `--token=val`, URL creds).
 */
export function redactArgs(args: readonly string[] | undefined): string[] | undefined {
  if (!args) {
    return undefined;
  }
  const out: string[] = [];
  let redactNext = false;
  for (const arg of args) {
    if (redactNext) {
      out.push(isEnvReference(arg) ? arg : REDACTED);
      redactNext = false;
      continue;
    }

    const eqIndex = arg.indexOf("=");
    if (arg.startsWith("-") && eqIndex > 1) {
      const flag = arg.slice(0, eqIndex);
      const val = arg.slice(eqIndex + 1);
      if (looksLikeSecretKeyName(flag.replace(/^-+/, "")) || looksLikeSecretValue(val).match) {
        out.push(`${flag}=${isEnvReference(val) ? val : REDACTED}`);
        continue;
      }
    }

    if (arg.startsWith("-") && looksLikeSecretKeyName(arg.replace(/^-+/, ""))) {
      out.push(arg);
      redactNext = true;
      continue;
    }

    out.push(redactText(arg));
  }
  return out;
}

/**
 * Redacts inline secrets, auth headers, and URL credentials from arbitrary text or stderr logs.
 */
export function redactText(text: string): string {
  let out = text;

  for (const pattern of KNOWN_SECRET_PREFIXES) {
    pattern.re.lastIndex = 0;
    out = out.replace(pattern.re, REDACTED);
  }

  out = out.replace(
    /(\b(?:Bearer|Basic|Token)\s+)([^\s"']+)/gi,
    (_m, prefix: string, tok: string) =>
      isEnvReference(tok) ? `${prefix}${tok}` : `${prefix}${REDACTED}`,
  );

  out = out.replace(
    /([a-z][a-z0-9+.-]*:\/\/[^/\s:@]+:)([^/\s@]+)(@)/gi,
    (_m, head: string, pass: string, at: string) =>
      isEnvReference(pass) ? `${head}${pass}${at}` : `${head}${REDACTED}${at}`,
  );

  out = out.replace(
    /\b([A-Za-z0-9_.-]*(?:key|secret|token|password|passwd|pwd|auth)[A-Za-z0-9_.-]*)\s*([=:])\s*(["']?)([^\s"',;]+)\3/gi,
    (_m, k: string, sep: string, quote: string, v: string) =>
      isEnvReference(v)
        ? `${k}${sep}${quote}${v}${quote}`
        : `${k}${sep}${quote}${REDACTED}${quote}`,
  );

  return out;
}
