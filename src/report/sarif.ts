import { getAllRuleMetadata } from "../analyzers/registry.js";
import type { DoctorReport, Finding, Severity } from "../types.js";

function toSarifLevel(sev: Severity): "error" | "warning" | "note" {
  switch (sev) {
    case "critical":
    case "high":
      return "error";
    case "medium":
      return "warning";
    case "low":
    case "info":
      return "note";
  }
}

function toSecuritySeverityScore(sev: Severity): string {
  switch (sev) {
    case "critical":
      return "9.5";
    case "high":
      return "7.5";
    case "medium":
      return "5.0";
    case "low":
      return "3.0";
    case "info":
      return "1.0";
  }
}

function normalizeArtifactUri(filePath: string | undefined): string {
  if (!filePath) {
    return ".mcp.json";
  }
  return filePath.replace(/\\/g, "/");
}

function buildLocation(finding: Finding): Record<string, unknown> {
  const physicalLocation: Record<string, unknown> = {
    artifactLocation: {
      uri: normalizeArtifactUri(finding.location.file),
    },
  };

  if (finding.location.line !== undefined) {
    physicalLocation.region = {
      startLine: finding.location.line,
      ...(finding.location.column !== undefined ? { startColumn: finding.location.column } : {}),
    };
  }

  const logicalLocations: { name: string; kind: string }[] = [];
  if (finding.server) {
    logicalLocations.push({ name: finding.server, kind: "module" });
  }
  if (finding.location.tool) {
    logicalLocations.push({ name: finding.location.tool, kind: "function" });
  }

  return {
    physicalLocation,
    ...(logicalLocations.length > 0 ? { logicalLocations } : {}),
  };
}

/**
 * Formats findings into a valid SARIF 2.1.0 document for GitHub Code Scanning.
 */
export function formatSarifReport(report: DoctorReport): string {
  const rulesMeta = getAllRuleMetadata();

  const sarif = {
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    version: "2.1.0",
    runs: [
      {
        tool: {
          driver: {
            name: "mcp-doctor",
            version: report.tool.version,
            informationUri: "https://github.com/gogofady/mcp-doctor",
            rules: rulesMeta.map((r) => ({
              id: r.id,
              name: r.title,
              shortDescription: { text: r.title },
              fullDescription: { text: r.description },
              helpUri: `https://github.com/gogofady/mcp-doctor/blob/main/${r.docsUrl}`,
              help: {
                text: `${r.rationale}\n\nRemediation: ${r.remediation}\n\nLimitations: ${r.limitations}`,
              },
              defaultConfiguration: {
                level: toSarifLevel(r.defaultSeverity),
              },
              properties: {
                category: r.category,
                "security-severity": toSecuritySeverityScore(r.defaultSeverity),
              },
            })),
          },
        },
        results: report.findings.map((f) => ({
          ruleId: f.ruleId,
          level: toSarifLevel(f.severity),
          message: {
            text: `${f.message}${f.evidence ? ` (Evidence: ${f.evidence})` : ""}`,
          },
          locations: [buildLocation(f)],
          properties: {
            severity: f.severity,
            confidence: f.confidence,
            ...(f.server ? { server: f.server } : {}),
            ...(f.client ? { client: f.client } : {}),
          },
        })),
      },
    ],
  };

  return JSON.stringify(sarif, null, 2) + "\n";
}
