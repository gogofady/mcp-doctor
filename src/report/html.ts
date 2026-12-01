import type { DoctorReport } from "../types.js";
import { escapeHtml } from "../util/sanitize.js";

/**
 * Generates a self-contained, zero-network HTML dashboard report with strict CSP and full escaping.
 */
export function formatHtmlReport(report: DoctorReport): string {
  const findingsRows = report.findings
    .map(
      (f) => `<tr>
        <td><span class="sev sev-${escapeHtml(f.severity)}">${escapeHtml(f.severity.toUpperCase())}</span></td>
        <td><code>${escapeHtml(f.ruleId)}</code></td>
        <td>${escapeHtml(f.server ?? "global")}</td>
        <td>${escapeHtml(f.location.tool ?? f.location.jsonPath ?? f.location.file ?? "-")}</td>
        <td>${escapeHtml(f.message)}</td>
        <td><code>${escapeHtml(f.evidence ?? "-")}</code></td>
        <td>${escapeHtml(f.remediation)}</td>
      </tr>`,
    )
    .join("\n");

  const tokenRows = report.tokenFootprint.servers
    .map(
      (s) => `<tr>
        <td>${escapeHtml(s.serverName)}</td>
        <td>${escapeHtml(s.client)}</td>
        <td data-num="${s.toolCount}">${s.toolCount}</td>
        <td data-num="${s.estimatedTokens}">${s.estimatedTokens}</td>
        <td data-num="${s.percentOfContextWindow}">${s.percentOfContextWindow.toFixed(2)}%</td>
        <td>${escapeHtml(s.largestTool ? `${s.largestTool.name} (~${s.largestTool.tokens})` : "-")}</td>
      </tr>`,
    )
    .join("\n");

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; connect-src 'none';" />
  <title>mcp-doctor Report</title>
  <style>
    :root {
      color-scheme: light dark;
      --bg: #ffffff;
      --fg: #111827;
      --muted: #6b7280;
      --card: #f9fafb;
      --border: #e5e7eb;
    }
    @media (prefers-color-scheme: dark) {
      :root {
        --bg: #0b0f17;
        --fg: #f3f4f6;
        --muted: #9ca3af;
        --card: #111827;
        --border: #1f2937;
      }
    }
    body { font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; background: var(--bg); color: var(--fg); margin: 0; padding: 24px; line-height: 1.5; }
    .wrap { max-width: 1200px; margin: 0 auto; }
    h1, h2 { margin-top: 0; }
    .cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 12px; margin: 16px 0 24px; }
    .card { background: var(--card); border: 1px solid var(--border); border-radius: 8px; padding: 12px 16px; }
    .card .label { font-size: 12px; color: var(--muted); text-transform: uppercase; }
    .card .val { font-size: 24px; font-weight: 700; }
    table { width: 100%; border-collapse: collapse; margin: 12px 0 28px; font-size: 14px; }
    th, td { text-align: left; padding: 8px 10px; border-bottom: 1px solid var(--border); vertical-align: top; }
    th { background: var(--card); cursor: pointer; user-select: none; }
    code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; word-break: break-word; }
    .sev { display: inline-block; padding: 2px 6px; border-radius: 4px; font-size: 11px; font-weight: 700; }
    .sev-critical { background: #991b1b; color: #fff; }
    .sev-high { background: #dc2626; color: #fff; }
    .sev-medium { background: #d97706; color: #fff; }
    .sev-low { background: #0284c7; color: #fff; }
    .sev-info { background: #4b5563; color: #fff; }
    .note { color: var(--muted); font-size: 13px; }
  </style>
</head>
<body>
  <div class="wrap">
    <h1>mcp-doctor Report</h1>
    <p class="note">Version ${escapeHtml(report.tool.version)} | Mode: ${escapeHtml(report.mode)} | Generated: ${escapeHtml(report.generatedAt)}</p>

    <div class="cards">
      <div class="card"><div class="label">Servers</div><div class="val">${report.summary.serversDiscovered}</div></div>
      <div class="card"><div class="label">Probed</div><div class="val">${report.summary.serversProbed}</div></div>
      <div class="card"><div class="label">Est. Tokens</div><div class="val">${report.tokenFootprint.totalEstimatedTokens}</div></div>
      <div class="card"><div class="label">Findings</div><div class="val">${report.summary.totalFindings}</div></div>
      <div class="card"><div class="label">Status</div><div class="val">${report.summary.failed ? "FAIL" : "PASS"}</div></div>
    </div>

    <h2>Context Footprint (Token Estimates)</h2>
    <p class="note">${escapeHtml(report.tokenFootprint.marginOfErrorNote)}</p>
    <table class="sortable">
      <thead>
        <tr><th>Server</th><th>Client</th><th>Tools</th><th>Est. Tokens</th><th>% Window</th><th>Largest Tool</th></tr>
      </thead>
      <tbody>${tokenRows}</tbody>
    </table>

    <h2>Findings</h2>
    <table class="sortable">
      <thead>
        <tr><th>Severity</th><th>Rule</th><th>Server</th><th>Target</th><th>Message</th><th>Evidence</th><th>Remediation</th></tr>
      </thead>
      <tbody>${findingsRows || '<tr><td colspan="7">No findings.</td></tr>'}</tbody>
    </table>
  </div>
  <script>
    document.querySelectorAll("table.sortable th").forEach(function(th, idx) {
      var asc = true;
      th.addEventListener("click", function() {
        var tbody = th.closest("table").querySelector("tbody");
        if (!tbody) return;
        var rows = Array.from(tbody.querySelectorAll("tr"));
        rows.sort(function(a, b) {
          var ca = a.children[idx];
          var cb = b.children[idx];
          if (!ca || !cb) return 0;
          var na = ca.getAttribute("data-num");
          var nb = cb.getAttribute("data-num");
          if (na !== null && nb !== null) {
            return asc ? Number(na) - Number(nb) : Number(nb) - Number(na);
          }
          return asc ? ca.textContent.localeCompare(cb.textContent) : cb.textContent.localeCompare(ca.textContent);
        });
        asc = !asc;
        rows.forEach(function(r) { tbody.appendChild(r); });
      });
    });
  </script>
</body>
</html>
`;
}
