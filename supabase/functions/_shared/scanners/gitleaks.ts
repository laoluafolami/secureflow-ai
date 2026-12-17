import {
  type FindingRecord,
  normalisePath,
  type Severity,
} from "../schema/envelope.ts";

/**
 * Gitleaks adapter (architecture v3.2 §10.2, §10.6).
 *
 * Only this adapter knows Gitleaks' raw JSON shape. The `Secret` and `Match`
 * fields are deliberately never read into a FindingRecord: they contain the
 * credential itself. Severity is a rule-class heuristic (Gitleaks emits
 * none); the reason is recorded so users can override it via policy.
 */
export interface GitleaksFinding {
  RuleID?: string;
  Description?: string;
  StartLine?: number;
  EndLine?: number;
  File?: string;
  Fingerprint?: string;
  // Secret / Match intentionally untyped: never accessed.
  [key: string]: unknown;
}

function severityFor(ruleId: string): { severity: Severity; reason: string } {
  const rule = ruleId.toLowerCase();
  if (
    rule.includes("private-key") || rule.includes("privatekey") ||
    rule.includes("rsa") || rule.includes("openssh")
  ) {
    return {
      severity: "critical",
      reason: "heuristic: private key material",
    };
  }
  if (
    rule.includes("aws") || rule.includes("gcp") || rule.includes("azure") ||
    rule.includes("database") || rule.includes("postgres") ||
    rule.includes("mysql") || rule.includes("mongodb")
  ) {
    return {
      severity: "critical",
      reason: "heuristic: cloud root or database credential",
    };
  }
  if (
    rule.includes("api-key") || rule.includes("apikey") ||
    rule.includes("token") || rule.includes("password") ||
    rule.includes("secret")
  ) {
    return {
      severity: "high",
      reason: "heuristic: API key / token / password",
    };
  }
  return { severity: "medium", reason: "heuristic: unclassified secret rule" };
}

export function normaliseGitleaks(
  report: GitleaksFinding[],
): FindingRecord[] {
  const findings: FindingRecord[] = [];
  for (const raw of report) {
    const ruleId = typeof raw.RuleID === "string" && raw.RuleID.length > 0
      ? raw.RuleID
      : "unknown-rule";
    const path = typeof raw.File === "string" ? normalisePath(raw.File) : "";
    if (path.length === 0) continue;
    const { severity, reason } = severityFor(ruleId);
    const description = typeof raw.Description === "string"
      ? raw.Description
      : "Secret detected";
    findings.push({
      scanner_id: "gitleaks",
      category: "secret",
      rule_id: ruleId,
      severity,
      raw_severity: null,
      severity_reason: reason,
      path,
      start_line: typeof raw.StartLine === "number" ? raw.StartLine : null,
      end_line: typeof raw.EndLine === "number" ? raw.EndLine : null,
      message: `Secret detected (${ruleId}): ${description}`,
      identity_key: typeof raw.Fingerprint === "string" &&
          raw.Fingerprint.length > 0
        ? raw.Fingerprint
        : "file",
      fixable: false,
      package_ecosystem: null,
      package_name: null,
      package_version: null,
      references: [],
    });
  }
  return findings;
}
