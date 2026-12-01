import fs from "node:fs";
import { defineConfig } from "tsup";

export default defineConfig([
  {
    entry: { index: "src/index.ts" },
    format: ["esm", "cjs"],
    dts: true,
    sourcemap: true,
    clean: true,
    target: "node20",
    splitting: false,
    external: ["js-tiktoken"],
  },
  {
    entry: { bin: "src/bin.ts" },
    format: ["esm"],
    dts: false,
    sourcemap: true,
    clean: false,
    target: "node20",
    splitting: false,
    external: ["js-tiktoken"],
    banner: {
      js: "#!/usr/bin/env node",
    },
    onSuccess() {
      if (fs.existsSync("dist/bin.js")) {
        fs.chmodSync("dist/bin.js", 0o755);
      }
    },
  },
]);
