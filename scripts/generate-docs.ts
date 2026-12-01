import fs from "node:fs";
import path from "node:path";
import { getAllRuleMetadata } from "../src/analyzers/registry.js";
import { generateConfigJsonSchema } from "../src/config/schema.js";
import { generateReportJsonSchema } from "../src/report/builder.js";

function renderRulesMarkdown(): string {
  const rules = getAllRuleMetadata();
  const lines: string[] = [
    "# Rules Catalog",
    "",
    "> This file is auto-generated from `src/analyzers/registry.ts` via `npm run docs:generate`.",
    "> Security and context rules are heuristics — zero findings never guarantees a server is safe.",
    "",
    "| Rule ID | Category | Default Severity | Confidence | Title |",
    "| --- | --- | --- | --- | --- |",
  ];

  for (const r of rules) {
    lines.push(
      `| [\`${r.id}\`](#${r.id.toLowerCase()}) | ${r.category} | \`${r.defaultSeverity}\` | ${r.defaultConfidence} | ${r.title} |`,
    );
  }

  for (const r of rules) {
    lines.push("");
    lines.push("---");
    lines.push("");
    lines.push(`## ${r.id}`);
    lines.push("");
    lines.push(`**${r.title}**`);
    lines.push("");
    lines.push(
      `- **Category**: \`${r.category}\` | **Default Severity**: \`${r.defaultSeverity}\` | **Confidence**: \`${r.defaultConfidence}\``,
    );
    lines.push("");
    lines.push(`### Description`);
    lines.push(r.description);
    lines.push("");
    lines.push(`### Rationale`);
    lines.push(r.rationale);
    lines.push("");
    lines.push(`### Remediation`);
    lines.push(r.remediation);
    lines.push("");
    lines.push(`### Examples`);
    lines.push(`- **Bad**: \`${r.exampleBad}\``);
    lines.push(`- **Good**: \`${r.exampleGood}\``);
    lines.push("");
    lines.push(`### Heuristic Limitations`);
    lines.push(r.limitations);
  }

  return lines.join("\n") + "\n";
}

function syncFile(filePath: string, expectedContent: string, checkOnly: boolean): boolean {
  const resolved = path.resolve(process.cwd(), filePath);
  const current = fs.existsSync(resolved) ? fs.readFileSync(resolved, "utf8") : undefined;
  if (checkOnly) {
    const normalizedCurrent = current?.replace(/\r\n/g, "\n");
    const normalizedExpected = expectedContent.replace(/\r\n/g, "\n");
    if (normalizedCurrent !== normalizedExpected) {
      console.error(`Out of date: ${filePath}. Run 'npm run docs:generate'.`);
      return false;
    }
    return true;
  }
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  fs.writeFileSync(resolved, expectedContent, "utf8");
  console.log(`Generated ${filePath}`);
  return true;
}

const checkOnly = process.argv.includes("--check");
const rulesMd = renderRulesMarkdown();
const configSchema = JSON.stringify(generateConfigJsonSchema(), null, 2) + "\n";
const reportSchema = JSON.stringify(generateReportJsonSchema(), null, 2) + "\n";

const ok =
  syncFile("docs/RULES.md", rulesMd, checkOnly) &&
  syncFile("schemas/mcp-doctor.config.schema.json", configSchema, checkOnly) &&
  syncFile("schemas/mcp-doctor.report.schema.json", reportSchema, checkOnly);

if (!ok) {
  process.exit(1);
}
