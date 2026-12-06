// Zero-width, bidirectional overrides, and invisible formatting chars.
const INVISIBLE_FORMAT_RE = /[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;

// C0/C1 control characters excluding tab (\u0009), LF (\u000A), CR (\u000D).
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g;

function findEscOrBellTerminator(input: string, start: number): number {
  for (let i = start; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    if (ch === 0x07) {
      return i + 1;
    }
    if (ch === 0x1b && input.charCodeAt(i + 1) === 0x5c) {
      return i + 2;
    }
  }
  return -1;
}

function findStringTerminator(input: string, start: number): number {
  for (let i = start; i < input.length; i++) {
    if (input.charCodeAt(i) === 0x1b && input.charCodeAt(i + 1) === 0x5c) {
      return i + 2;
    }
  }
  return -1;
}

/**
 * Single-pass O(n) parser stripping ANSI CSI, OSC, DCS/SOS/PM/APC, and Fe/Fp sequences
 * without regex backtracking risk.
 */
function stripAnsiEscapeSequences(input: string): string {
  let out = "";
  let i = 0;
  while (i < input.length) {
    const code = input.charCodeAt(i);
    if (code !== 0x1b && code !== 0x9b) {
      out += input.charAt(i);
      i++;
      continue;
    }

    const next = input.charCodeAt(i + 1);
    if (next === 0x5b) {
      let j = i + 2;
      while (j < input.length && input.charCodeAt(j) >= 0x30 && input.charCodeAt(j) <= 0x3f) {
        j++;
      }
      while (j < input.length && input.charCodeAt(j) >= 0x20 && input.charCodeAt(j) <= 0x2f) {
        j++;
      }
      const finalCode = input.charCodeAt(j);
      if (finalCode >= 0x40 && finalCode <= 0x7e) {
        i = j + 1;
        continue;
      }
    }

    if (next === 0x5d) {
      const end = findEscOrBellTerminator(input, i + 2);
      if (end !== -1) {
        i = end;
        continue;
      }
    }

    if (next === 0x50 || next === 0x58 || next === 0x5e || next === 0x5f) {
      const end = findStringTerminator(input, i + 2);
      if (end !== -1) {
        i = end;
        continue;
      }
    }

    if ((next >= 0x40 && next <= 0x5a) || (next >= 0x5c && next <= 0x5f)) {
      i += 2;
      continue;
    }

    out += input.charAt(i);
    i++;
  }
  return out;
}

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
  let cleaned = stripAnsiEscapeSequences(input);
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
