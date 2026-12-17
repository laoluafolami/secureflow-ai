/**
 * Shared security-policy evaluator (Phase 7, §4, §10).
 *
 * Pure and Deno-free so the same code runs in the customer's GitHub Actions
 * runner (via the action bundle) and in Deno tests. The gate is evaluated
 * locally in the customer's workflow — exit 0 pass, 1 policy failure,
 * 2 scanner error (handled by the caller) — so it survives a platform
 * outage. Advisory mode never blocks, and a missing policy bundle forces
 * advisory.
 */

export type PolicyMode = "advisory" | "enforcing";

export interface PolicyRules {
  max_critical?: number | null;
  max_high?: number | null;
  max_medium?: number | null;
  max_low?: number | null;
  blocked_categories?: string[];
  blocked_scanners?: string[];
}

export interface SecurityPolicy {
  mode: PolicyMode;
  rules: PolicyRules;
}

/** Minimal finding shape the evaluator needs (structural subset). */
export interface EvaluableFinding {
  scanner_id: string;
  category: string;
  rule_id: string;
  severity: string;
  path?: string;
  message?: string;
}

export type SeverityCounts = Record<string, number>;

export interface PolicyViolation {
  field: string;
  limit: number | string | null;
  actual: number;
  detail?: string;
}

export interface PolicyVerdict {
  verdict: "pass" | "fail";
  mode: PolicyMode;
  /** 0 = pass (or advisory fail), 1 = enforcing fail. */
  exitCode: 0 | 1;
  reason: string;
  counts: SeverityCounts;
  violations: PolicyViolation[];
}

const SEVERITY_FIELDS: ReadonlyArray<readonly [string, keyof PolicyRules]> = [
  ["critical", "max_critical"],
  ["high", "max_high"],
  ["medium", "max_medium"],
  ["low", "max_low"],
];

export function countBySeverity(
  findings: readonly EvaluableFinding[],
): SeverityCounts {
  const counts: SeverityCounts = {
    critical: 0,
    high: 0,
    medium: 0,
    low: 0,
    unknown: 0,
  };
  for (const finding of findings) {
    const key = finding.severity in counts ? finding.severity : "unknown";
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}

function violationForBlocked(
  findings: readonly EvaluableFinding[],
  blocked: readonly string[] | undefined,
  pick: (f: EvaluableFinding) => string,
  field: string,
): PolicyViolation[] {
  if (!blocked || blocked.length === 0) return [];
  const blockedSet = new Set(blocked);
  const hits = findings.filter((f) => blockedSet.has(pick(f)));
  if (hits.length === 0) return [];
  return [{
    field,
    limit: blocked.join(","),
    actual: hits.length,
    detail: [...new Set(hits.map((f) => `${f.scanner_id}:${f.rule_id}`))].join(
      ", ",
    ),
  }];
}

export function evaluatePolicy(
  findings: readonly EvaluableFinding[],
  policy: SecurityPolicy | null,
): PolicyVerdict {
  const counts = countBySeverity(findings);

  if (policy === null) {
    return {
      verdict: "pass",
      mode: "advisory",
      exitCode: 0,
      reason: "no policy bundle supplied; advisory by default",
      counts,
      violations: [],
    };
  }

  const violations: PolicyViolation[] = [];
  for (const [severity, field] of SEVERITY_FIELDS) {
    const limit = policy.rules[field];
    const actual = counts[severity] ?? 0;
    if (typeof limit === "number" && actual > limit) {
      violations.push({
        field: `max_${severity}`,
        limit,
        actual,
      });
    }
  }
  violations.push(
    ...violationForBlocked(
      findings,
      policy.rules.blocked_categories,
      (f) => f.category,
      "blocked_categories",
    ),
    ...violationForBlocked(
      findings,
      policy.rules.blocked_scanners,
      (f) => f.scanner_id,
      "blocked_scanners",
    ),
  );

  const failed = violations.length > 0;
  const exitCode: 0 | 1 = failed && policy.mode === "enforcing" ? 1 : 0;
  return {
    verdict: failed ? "fail" : "pass",
    mode: policy.mode,
    exitCode,
    reason: failed
      ? `policy violations: ${violations.map((v) => v.field).join(", ")}`
      : "within policy limits",
    counts,
    violations,
  };
}

/** Parse a policy bundle (action input / stored rules). Throws on bad input. */
export function parsePolicy(input: unknown): SecurityPolicy {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new Error("policy must be a JSON object");
  }
  const raw = input as Record<string, unknown>;
  const mode = raw.mode === "enforcing" ? "enforcing" : "advisory";
  const rulesRaw = (raw.rules ?? {}) as Record<string, unknown>;

  const rules: PolicyRules = {};
  for (
    const field of [
      "max_critical",
      "max_high",
      "max_medium",
      "max_low",
    ] as const
  ) {
    const value = rulesRaw[field];
    if (value === undefined || value === null) continue;
    if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
      throw new Error(`${field} must be a non-negative integer`);
    }
    rules[field] = value;
  }
  for (const field of ["blocked_categories", "blocked_scanners"] as const) {
    const value = rulesRaw[field];
    if (value === undefined || value === null) continue;
    if (!Array.isArray(value) || value.some((v) => typeof v !== "string")) {
      throw new Error(`${field} must be an array of strings`);
    }
    rules[field] = value as string[];
  }
  return { mode, rules };
}
