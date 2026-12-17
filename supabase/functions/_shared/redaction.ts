import type { FindingRecord } from "./schema/envelope.ts";

/**
 * Secret redaction and detection (architecture v3.2 §10.2, §10.5).
 *
 * Redaction runs in the action, where raw scanner output exists, so secret
 * values never leave the customer's runner. Detection is also exported for
 * the server-side guard in ingest-scan (Phase 5): the backend does not trust
 * client redaction. Detection returns only rule names — never the value.
 */

const REDACTED = "[REDACTED]";

/** Named patterns for known credential shapes. */
const SECRET_PATTERNS: { name: string; pattern: RegExp }[] = [
  { name: "private_key", pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  {
    name: "github_token",
    pattern: /\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9_]{20,}\b/,
  },
  { name: "github_fine_grained", pattern: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/ },
  { name: "aws_access_key", pattern: /\b(AKIA|ASIA)[0-9A-Z]{16}\b/ },
  { name: "openai_key", pattern: /\bsk-[A-Za-z0-9_-]{16,}\b/ },
  { name: "slack_token", pattern: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/ },
  {
    name: "jwt",
    pattern:
      /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/,
  },
  {
    name: "url_credentials",
    pattern: /[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:[^\s/@]+@/i,
  },
  {
    name: "connection_string",
    pattern: /\b(postgres(ql)?|mysql|mongodb(\+srv)?|redis|amqp):\/\/[^\s]+/i,
  },
  {
    name: "generic_assignment",
    pattern:
      /\b(password|passwd|secret|api[_-]?key|token)\s*[:=]\s*(".*?"|'.*?'|[^\s]{8,})/i,
  },
];

/**
 * High-entropy runs of >= 20 chars. Character-class diversity requirement
 * keeps plain hex SHAs and hashes out: a 40-char lowercase hex string has
 * only one class, so commit SHAs stay allowlisted by construction.
 */
export function findHighEntropyRun(value: string): string | null {
  const runs = value.match(/[A-Za-z0-9_\-+/=]{20,}/g) ?? [];
  for (const run of runs) {
    if (/^[0-9a-f]{40}$/.test(run)) continue; // commit SHA allowlist
    const classes = new Set<string>();
    if (/[a-z]/.test(run)) classes.add("lower");
    if (/[A-Z]/.test(run)) classes.add("upper");
    if (/[0-9]/.test(run)) classes.add("digit");
    if (/[^A-Za-z0-9]/.test(run)) classes.add("symbol");
    if (classes.size >= 3) return run;
  }
  return null;
}

/** Returns the name of the first detection rule that matches, or null. */
export function detectSecret(value: string): string | null {
  for (const { name, pattern } of SECRET_PATTERNS) {
    if (pattern.test(value)) return name;
  }
  if (findHighEntropyRun(value) !== null) return "high_entropy";
  return null;
}

function redactValue(value: string): string {
  let out = value.replace(
    /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
    REDACTED,
  );
  for (const { pattern } of SECRET_PATTERNS) {
    out = out.replace(new RegExp(pattern.source, "gi"), (match) => {
      // Keep the key name of `password: ...` assignments readable.
      const assignment = match.match(/^([A-Za-z_ -]*[:=]\s*)/);
      if (assignment?.[1]) return assignment[1] + REDACTED;
      return REDACTED;
    });
  }
  const run = findHighEntropyRun(out);
  if (run !== null) out = out.split(run).join(REDACTED);
  return out;
}

/**
 * Return a copy of the finding with every free-text field scrubbed.
 * `path` and `rule_id` are identifiers, not scrubbed here — path safety is
 * enforced separately, and rule ids come from the tool's rule catalogue.
 */
export function redactFinding(finding: FindingRecord): FindingRecord {
  return {
    ...finding,
    message: redactValue(finding.message),
    severity_reason: redactValue(finding.severity_reason),
    package_name: finding.package_name === null
      ? null
      : redactValue(finding.package_name),
    references: finding.references.map((ref) => redactValue(ref)),
  };
}

export function redactFindings(findings: FindingRecord[]): FindingRecord[] {
  return findings.map(redactFinding);
}
