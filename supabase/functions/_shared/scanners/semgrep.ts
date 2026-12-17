import {
  type FindingRecord,
  normalisePath,
  type Severity,
} from "../schema/envelope.ts";

/**
 * Semgrep adapter (architecture v3.2 §10.2, §10.6).
 *
 * Severity mapping follows §10.6: `metadata.severity` first, then
 * `extra.severity` ERROR/WARNING/INFO → high/medium/low. ERROR is never
 * critical. `raw_severity` preserves the tool's own value verbatim.
 */
export interface SemgrepResult {
  check_id?: string;
  path?: string;
  start?: { line?: number; col?: number };
  end?: { line?: number; col?: number };
  extra?: {
    message?: string;
    severity?: string;
    fingerprint?: string;
    metadata?: {
      severity?: string;
      impact?: string;
      confidence?: string;
      category?: string;
      cwe?: string | string[];
      references?: string[];
    };
  };
}

export interface SemgrepReport {
  results?: SemgrepResult[];
}

function severityFor(result: SemgrepResult): {
  severity: Severity;
  raw: string | null;
  reason: string;
} {
  const metaSeverity = result.extra?.metadata?.severity;
  if (typeof metaSeverity === "string" && metaSeverity.length > 0) {
    const v = metaSeverity.toLowerCase();
    if (v === "critical" || v === "high" || v === "medium" || v === "low") {
      return {
        severity: v,
        raw: metaSeverity,
        reason: "semgrep metadata.severity",
      };
    }
  }
  const extra = result.extra?.severity;
  if (typeof extra === "string" && extra.length > 0) {
    const v = extra.toUpperCase();
    if (v === "ERROR") {
      return { severity: "high", raw: extra, reason: "semgrep ERROR→high" };
    }
    if (v === "WARNING") {
      return {
        severity: "medium",
        raw: extra,
        reason: "semgrep WARNING→medium",
      };
    }
    if (v === "INFO") {
      return { severity: "low", raw: extra, reason: "semgrep INFO→low" };
    }
    return {
      severity: "unknown",
      raw: extra,
      reason: "unrecognised semgrep severity",
    };
  }
  return {
    severity: "unknown",
    raw: null,
    reason: "semgrep emitted no severity",
  };
}

export function normaliseSemgrep(report: SemgrepReport): FindingRecord[] {
  const findings: FindingRecord[] = [];
  for (const result of report.results ?? []) {
    const ruleId = typeof result.check_id === "string" &&
        result.check_id.length > 0
      ? result.check_id
      : "unknown-rule";
    const path = typeof result.path === "string"
      ? normalisePath(result.path)
      : "";
    if (path.length === 0) continue;
    const { severity, raw, reason } = severityFor(result);
    const category = typeof result.extra?.metadata?.category === "string"
      ? result.extra.metadata.category
      : "sast";
    const message = typeof result.extra?.message === "string"
      ? result.extra.message
      : ruleId;
    const fingerprint = result.extra?.fingerprint;
    findings.push({
      scanner_id: "semgrep",
      category,
      rule_id: ruleId,
      severity,
      raw_severity: raw,
      severity_reason: reason,
      path,
      start_line: typeof result.start?.line === "number"
        ? result.start.line
        : null,
      end_line: typeof result.end?.line === "number" ? result.end.line : null,
      message,
      identity_key: typeof fingerprint === "string" && fingerprint.length > 0
        ? fingerprint
        : "file",
      fixable: false,
      package_ecosystem: null,
      package_name: null,
      package_version: null,
      references: Array.isArray(result.extra?.metadata?.references)
        ? result.extra.metadata.references.filter((r) => typeof r === "string")
        : [],
    });
  }
  return findings;
}
