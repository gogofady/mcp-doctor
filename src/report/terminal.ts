import { createColors } from "picocolors";
import type { DoctorReport, Severity } from "../types.js";
import { sanitizeTerminalText, truncateText } from "../util/sanitize.js";

export interface TerminalFormatOptions {
  color?: boolean | undefined;
  quiet?: boolean | undefined;
  verbose?: boolean | undefined;
}

function severityLabel(sev: Severity): string {
  switch (sev) {
    case "critical":
      return "CRIT";
    case "high":
      return "HIGH";
    case "medium":
      return "MED ";
    case "low":
      return "LOW ";
    case "info":
      return "INFO";
  }
}

/**
 * Renders a concise, 80-column friendly terminal report with ANSI escape sanitization.
 */
export function formatTerminalReport(
  report: DoctorReport,
  options: TerminalFormatOptions = {},
): string {
  const useColor = options.color ?? (process.stdout.isTTY && process.env.NO_COLOR === undefined);
  const c = createColors(useColor);

  const colorSev = (sev: Severity, text: string): string => {
    switch (sev) {
      case "critical":
        return c.bgRed(c.white(c.bold(text)));
      case "high":
        return c.red(c.bold(text));
      case "medium":
        return c.yellow(c.bold(text));
      case "low":
        return c.cyan(text);
      case "info":
        return c.gray(text);
    }
  };

  const lines: string[] = [];

  lines.push(
    `${c.bold("mcp-doctor")} v${report.tool.version}  ${c.dim(`mode=${report.mode}`)}  ${c.dim(`servers=${report.summary.serversDiscovered}`)}  ${c.dim(`probed=${report.summary.serversProbed}`)}`,
  );
  lines.push(
    `Findings: ${c.red(`${report.summary.bySeverity.critical} crit`)}, ${c.red(`${report.summary.bySeverity.high} high`)}, ${c.yellow(`${report.summary.bySeverity.medium} med`)}, ${c.cyan(`${report.summary.bySeverity.low} low`)}, ${c.gray(`${report.summary.bySeverity.info} info`)}`,
  );

  if (options.quiet && report.findings.length === 0) {
    return lines.join("\n") + "\n";
  }

  // Discovered servers summary
  if (report.discovery.servers.length > 0 && !options.quiet) {
    lines.push("");
    lines.push(c.bold("Discovered Servers"));
    lines.push(c.dim("SERVER                 CLIENT          TRANSPORT  SOURCE"));
    for (const srv of report.discovery.servers) {
      const nameCol = truncateText(sanitizeTerminalText(srv.name, 22), 21).padEnd(22);
      const clientCol = truncateText(srv.client, 14).padEnd(15);
      const trCol = srv.transport.padEnd(10);
      const srcCol = sanitizeTerminalText(srv.sourceFile, 45);
      lines.push(`${nameCol} ${clientCol} ${trCol} ${c.dim(srcCol)}`);
    }
  }

  // Token footprint section
  lines.push("");
  lines.push(c.bold("Context Footprint (Token Estimates)"));
  if (!report.tokenFootprint.liveDataAvailable) {
    lines.push(
      c.dim(
        "Static scan (0 commands executed). Run `mcp-doctor probe` or `mcp-doctor scan --from-snapshot <file>` for live tool token counts.",
      ),
    );
  } else {
    lines.push(
      `Estimated Total: ${c.bold(String(report.tokenFootprint.totalEstimatedTokens))} tokens (${report.tokenFootprint.percentOfContextWindow}% of ${report.tokenFootprint.contextWindow.toLocaleString("en-US")} window)`,
    );
    lines.push(c.dim(report.tokenFootprint.marginOfErrorNote));
    lines.push("");
    lines.push(c.dim("SERVER                 TOOLS  EST.TOKENS  %WINDOW  LARGEST TOOL"));
    for (const s of report.tokenFootprint.servers) {
      const nameCol = truncateText(sanitizeTerminalText(s.serverName, 22), 21).padEnd(22);
      const toolsCol = String(s.toolCount).padStart(5);
      const tokCol = String(s.estimatedTokens).padStart(10);
      const pctCol = `${s.percentOfContextWindow.toFixed(2)}%`.padStart(8);
      const largest = s.largestTool
        ? `${sanitizeTerminalText(s.largestTool.name, 24)} (~${s.largestTool.tokens})`
        : "-";
      lines.push(`${nameCol} ${toolsCol} ${tokCol} ${pctCol}  ${largest}`);
    }
    if (report.tokenFootprint.recommendations.length > 0) {
      lines.push("");
      lines.push(c.bold("Context Optimization Suggestions"));
      for (const rec of report.tokenFootprint.recommendations) {
        lines.push(`- ${sanitizeTerminalText(rec.message, 140)}`);
      }
    }
  }

  // Findings
  lines.push("");
  lines.push(c.bold("Findings"));
  if (report.findings.length === 0) {
    lines.push(c.green("No findings reported."));
  } else {
    for (const f of report.findings) {
      const badge = colorSev(f.severity, `[${severityLabel(f.severity)}]`);
      const target = f.server
        ? `${sanitizeTerminalText(f.server, 30)}${f.location.tool ? `:${sanitizeTerminalText(f.location.tool, 30)}` : ""}`
        : sanitizeTerminalText(f.location.file ?? "global", 40);
      lines.push(`${badge} ${c.bold(f.ruleId)} ${c.dim(`(${target})`)}`);
      lines.push(`  ${sanitizeTerminalText(f.message, 180)}`);
      if (options.verbose && f.evidence) {
        lines.push(`  ${c.dim(`Evidence: ${sanitizeTerminalText(f.evidence, 160)}`)}`);
      }
      if (options.verbose) {
        lines.push(`  ${c.dim(`Fix: ${sanitizeTerminalText(f.remediation, 160)}`)}`);
      }
    }
  }

  lines.push("");
  lines.push(
    report.summary.failed
      ? c.red(`Result: FAIL (findings >= ${report.summary.failOn})`)
      : c.green(`Result: PASS (threshold ${report.summary.failOn})`),
  );

  return lines.join("\n") + "\n";
}
