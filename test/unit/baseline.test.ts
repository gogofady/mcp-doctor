import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { canonicalizeJson, hashToolDefinition } from "../../src/baseline/hash.js";
import {
  buildLockfile,
  diffBaseline,
  readLockfile,
  serializeLockfile,
  writeLockfile,
} from "../../src/baseline/lockfile.js";

describe("baseline/hash & lockfile", () => {
  it("canonicalizes objects deterministically regardless of key order", () => {
    const a = { z: 1, a: { d: true, b: [1, undefined, { y: 2, x: 1 }] }, skip: undefined };
    const b = { a: { b: [1, undefined, { x: 1, y: 2 }], d: true }, z: 1 };
    expect(canonicalizeJson(a)).toBe(canonicalizeJson(b));
    expect(canonicalizeJson(null)).toBe("null");
    expect(canonicalizeJson("hi")).toBe('"hi"');
  });

  it("computes stable SHA-256 hashes for tools with equivalent schemas", () => {
    const h1 = hashToolDefinition({
      name: "search",
      description: "Search docs",
      inputSchema: {
        type: "object",
        properties: { q: { type: "string" }, limit: { type: "number" } },
      },
    });
    const h2 = hashToolDefinition({
      name: "search",
      description: "Search docs",
      inputSchema: {
        properties: { limit: { type: "number" }, q: { type: "string" } },
        type: "object",
      },
    });
    const h3 = hashToolDefinition({ name: "minimal" });
    expect(h1).toBe(h2);
    expect(h1).toHaveLength(64);
    expect(h3).not.toBe(h1);
  });

  it("writes, reads, and diffs baseline lockfiles for added/removed/modified tools", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mcpd-lock-"));
    try {
      const lockPath = path.join(tmpDir, ".mcp-doctor.lock.json");
      expect(readLockfile(lockPath)).toBeUndefined();

      const lock = buildLockfile(
        [
          {
            serverName: "srv-b",
            tools: [{ name: "tool_b", description: "B" }],
          },
          {
            serverName: "srv-a",
            tools: [
              { name: "keep", description: "unchanged", inputSchema: { type: "object" } },
              { name: "mutate", description: "before", inputSchema: { type: "object" } },
              { name: "drop", description: "to be removed", inputSchema: { type: "object" } },
            ],
          },
        ],
        "2026-12-01T00:00:00.000Z",
      );

      writeLockfile(lockPath, lock);
      const loaded = readLockfile(lockPath);
      expect(loaded).toBeDefined();
      if (!loaded) throw new Error("Expected loaded lockfile");
      expect(serializeLockfile(lock)).toContain('"srv-a"');

      const diffs = diffBaseline(loaded, [
        {
          serverName: "srv-a",
          tools: [
            { name: "keep", description: "unchanged", inputSchema: { type: "object" } },
            { name: "mutate", description: "AFTER POISON", inputSchema: { type: "object" } },
            { name: "brand_new", description: "added tool", inputSchema: { type: "object" } },
          ],
        },
        {
          serverName: "untracked",
          tools: [{ name: "x", description: "x" }],
        },
      ]);

      expect(diffs).toHaveLength(3);
      expect(diffs.map((d) => `${d.toolName}:${d.change}`).sort()).toEqual([
        "brand_new:added",
        "drop:removed",
        "mutate:modified",
      ]);

      fs.writeFileSync(lockPath, "{}", "utf8");
      expect(() => readLockfile(lockPath)).toThrow(/Invalid lockfile format/);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
