// Matches ANSI CSI, OSC, DCS/PM/APC, and single-char ESC sequences (multi-char branches must precede Fe/Fp fallback).
const ANSI_ESCAPE_RE =
  // eslint-disable-next-line no-control-regex
  /[\u001B\u009B](?:\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001B]*(?:\u0007|\u001B\\)|[PX^_][^\u001B]*\u001B\\|[@-Z\\-_])/g;

// Zero-width, bidirectional overrides, and invisible formatting chars.
const INVISIBLE_FORMAT_RE = /[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;

// C0/C1 control characters excluding tab (\u0009), LF (\u000A), CR (\u000D).
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g;

/**
 * Removes Unicode tag characters (U+E0000..U+E007F) which are invisible ASCII mirrors.
 */
function stripUnicodeTagChars(input: string): string {
  let out = "";
  for (const ch of input) {
    const code = ch.codePointAt(0);
    if (code !== undefined && code >= 0xe0000 && code <= 0xe007f) {
      continue;
    }
    out += ch;
  }
  return out;
}

/**
 * Strips terminal escape sequences, control characters, bidi overrides, and invisible tag characters.
 */
export function stripAnsiAndControls(input: string, preserveNewlines = false): string {
  let cleaned = input.replace(ANSI_ESCAPE_RE, "");
  cleaned = stripUnicodeTagChars(cleaned);
  cleaned = cleaned.replace(INVISIBLE_FORMAT_RE, "");
  cleaned = cleaned.replace(CONTROL_CHARS_RE, "");
  if (!preserveNewlines) {
    cleaned = cleaned.replace(/[\r\n\t]+/g, " ");
  }
  return cleaned;
}

/**
 * Truncates text to maxLen characters, appending an ellipsis when truncated.
 */
export function truncateText(input: string, maxLen: number): string {
  if (maxLen <= 0) {
    return "";
  }
  if (input.length <= maxLen) {
    return input;
  }
  if (maxLen === 1) {
    return "…";
  }
  return `${input.slice(0, maxLen - 1)}…`;
}

/**
 * Sanitizes untrusted server-supplied text before rendering in terminal output.
 */
export function sanitizeTerminalText(input: string, maxLen = 200): string {
  const cleaned = stripAnsiAndControls(input, false).replace(/\s+/g, " ").trim();
  return truncateText(cleaned, maxLen);
}

/**
 * Escapes all HTML-significant characters for safe text and attribute interpolation.
 */
export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
    .replace(/`/g, "&#96;");
}
