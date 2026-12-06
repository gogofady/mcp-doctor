import { describe, expect, it } from "vitest";
import {
  escapeHtml,
  sanitizeTerminalText,
  stripAnsiAndControls,
  truncateText,
} from "../../src/util/sanitize.js";

describe("util/sanitize", () => {
  it("strips ANSI CSI, OSC title injection, bidi overrides, zero-width, control chars, and Unicode tags", () => {
    const tagPayload = String.fromCodePoint(0xe0001, 0xe0069, 0xe0067, 0xe007f);
    const input =
      "\u001b[31mred\u001b[1 q\u001b[0m \u001b]0;fake-title\u0007 \u001b]0;st-title\u001b\\ \u001bPsecret\u001b\\ \u001bM " +
      "ok\u200B\u202Ertl\u2066\u0000\u0007" +
      tagPayload +
      "\nline2";

    expect(stripAnsiAndControls(input, false)).toBe("red     okrtl line2");
    expect(stripAnsiAndControls(input, true)).toBe("red     okrtl\nline2");

    // Unclosed / non-escape sequences and linear performance under adversarial ESC repeats.
    expect(stripAnsiAndControls("\u001b[12\u001b]no-end\u001bPno-st\u001b1\u001b")).toBe(
      "[12no-endno-st1",
    );
    const adversarial = "\u001b[".repeat(10000) + "\nsafe";
    const start = performance.now();
    expect(stripAnsiAndControls(adversarial, true)).toContain("\nsafe");
    expect(performance.now() - start).toBeLessThan(250);
  });

  it("handles truncateText boundary cases", () => {
    expect(truncateText("hello", 0)).toBe("");
    expect(truncateText("hello", -5)).toBe("");
    expect(truncateText("hello", 1)).toBe("…");
    expect(truncateText("hello", 5)).toBe("hello");
    expect(truncateText("hello world", 6)).toBe("hello…");
  });

  it("sanitizes terminal text and collapses whitespace", () => {
    const dirty = "  \u001b[1;32mHello\u001b[0m\t\r\n  world   from   MCP  ";
    expect(sanitizeTerminalText(dirty)).toBe("Hello world from MCP");
    expect(sanitizeTerminalText(dirty, 10)).toBe("Hello wor…");
  });

  it("escapes all HTML dangerous characters", () => {
    const payload = `<script>alert("xss" & '1' + \`2\`)</script>`;
    expect(escapeHtml(payload)).toBe(
      "&lt;script&gt;alert(&quot;xss&quot; &amp; &#39;1&#39; + &#96;2&#96;)&lt;/script&gt;",
    );
  });
});
