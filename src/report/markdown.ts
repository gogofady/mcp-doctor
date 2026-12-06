import type { DoctorReport } from "../types.js";
import { sanitizeTerminalText } from "../util/sanitize.js";

function mdCell(text: string): string {
  return sanitizeTerminalText(text, 240).replace(/\\/g, "\\\\").replace(/\|/g, "\\|");
}

/**
 * Renders a concise GitHub-flavored Markdown report suitable for PR comments and job summaries.
 */
export function formatMarkdownReport(report: DoctorReport): string {
  const lines: string[] = [];

  lines.push(`# mcp-doctor Report (${report.summary.failed ? "FAIL" : "PASS"})`);
  lines.push("");
  lines.push(
    `- **Mode**: \`${report.mode}\` | **Servers Discovered**: ${report.summary.serversDiscovered} | **Probed**: ${report.summary.serversProbed}`,
  );
  lines.push(
    `- **Findings**: ${report.summary.bySeverity.critical} critical, ${report.summary.bySeverity.high} high, ${report.summary.bySeverity.medium} medium, ${report.summary.bySeverity.low} low, ${report.summary.bySeverity.info} info (fail-on: \`${report.summary.failOn}\`)`,
  );

  lines.push("");
  lines.push("## Context Footprint (Token Estimates)");
  if (!report.tokenFootprint.liveDataAvailable) {
    lines.push(
      "_Static scan only (no servers executed). Run `mcp-doctor probe` or `mcp-doctor scan --from-snapshot <file>` for live token estimates._",
    );
  } else {
    lines.push(
      `**Estimated Total**: ~${report.tokenFootprint.totalEstimatedTokens} tokens (${report.tokenFootprint.percentOfContextWindow}% of ${report.tokenFootprint.contextWindow.toLocaleString("en-US")} context window). _${report.tokenFootprint.marginOfErrorNote}_`,
    );
    lines.push("");
    lines.push("| Server | Client | Tools | Est. Tokens | % Window | Largest Tool |");
    lines.push("| --- | --- | ---: | ---: | ---: | --- |");
    for (const s of report.tokenFootprint.servers) {
      const largest = s.largestTool ? `${s.largestTool.name} (~${s.largestTool.tokens})` : "-";
      lines.push(
        `| ${mdCell(s.serverName)} | ${s.client} | ${s.toolCount} | ${s.estimatedTokens} | ${s.percentOfContextWindow.toFixed(2)}% | ${mdCell(largest)} |`,
      );
    }
  }

  lines.push("");
  lines.push("## Findings");
  if (report.findings.length === 0) {
    lines.push("No findings reported.");
  } else {
    lines.push("| Severity | Rule | Server | Target | Message |");
    lines.push("| --- | --- | --- | --- | --- |");
    for (const f of report.findings) {
      const target = f.location.tool ?? f.location.jsonPath ?? f.location.file ?? "-";
      lines.push(
        `| \`${f.severity}\` | \`${f.ruleId}\` | ${mdCell(f.server ?? "global")} | ${mdCell(target)} | ${mdCell(f.message)} |`,
      );
    }
  }

  return lines.join("\n") + "\n";
}
