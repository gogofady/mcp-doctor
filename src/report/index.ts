import type { DoctorReport, OutputFormat } from "../types.js";
import { formatHtmlReport } from "./html.js";
import { formatJsonReport } from "./json.js";
import { formatMarkdownReport } from "./markdown.js";
import { formatSarifReport } from "./sarif.js";
import { formatTerminalReport, type TerminalFormatOptions } from "./terminal.js";

export function formatReport(
  report: DoctorReport,
  format: OutputFormat,
  terminalOptions?: TerminalFormatOptions,
): string {
  switch (format) {
    case "terminal":
      return formatTerminalReport(report, terminalOptions);
    case "json":
      return formatJsonReport(report);
    case "sarif":
      return formatSarifReport(report);
    case "html":
      return formatHtmlReport(report);
    case "markdown":
      return formatMarkdownReport(report);
  }
}

export {
  buildDoctorReport,
  DoctorReportZodSchema,
  generateReportJsonSchema,
  REPORT_SCHEMA_VERSION,
} from "./builder.js";
export { formatHtmlReport } from "./html.js";
export { formatJsonReport } from "./json.js";
export { formatMarkdownReport } from "./markdown.js";
export { formatSarifReport } from "./sarif.js";
export { formatTerminalReport } from "./terminal.js";
