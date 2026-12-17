/**
 * Canonical scan-ingestion envelope (architecture v3.2 §4, §10.2).
 *
 * This module is the single schema shared by the GitHub Action (which
 * serialises batches) and the ingest-scan Edge Function (which validates
 * them). It must stay free of runtime-specific globals so both sides — and
 * the root typecheck — can consume it.
 */

export const SCHEMA_VERSION = 1;

/** Hard cap of findings per HTTP request, total across all scanners (§4). */
export const MAX_FINDINGS_PER_REQUEST = 250;

export const SCANNER_IDS = ["gitleaks", "semgrep", "trivy", "checkov"] as const;
export type ScannerId = (typeof SCANNER_IDS)[number];

export const SEVERITIES = [
  "critical",
  "high",
  "medium",
  "low",
  "unknown",
] as const;
export type Severity = (typeof SEVERITIES)[number];

export type ScannerStatus = "complete" | "failed" | "partial";

export interface FindingRecord {
  scanner_id: ScannerId;
  category: string;
  rule_id: string;
  severity: Severity;
  /** The tool's own severity, preserved verbatim (§10.6). */
  raw_severity: string | null;
  /** How the severity was derived (mapping or heuristic reason). */
  severity_reason: string;
  path: string;
  start_line: number | null;
  end_line: number | null;
  message: string;
  /** Stable identity within (scanner, category, rule, path); see §10.3. */
  identity_key: string;
  fixable: boolean;
  package_ecosystem: string | null;
  package_name: string | null;
  package_version: string | null;
  references: string[];
}

export interface ScanMeta {
  external_id: string;
  commit_sha: string;
  ref: string;
  event: "push" | "pull_request" | "schedule" | "workflow_dispatch";
  started_at: string;
  completed_at: string;
  action_version: string;
  runner_os: string;
  batches_expected: number;
}

export interface ScannerMeta {
  scanner_id: ScannerId;
  status: ScannerStatus;
  tool_version: string;
  config_hash: string;
  truncated: boolean;
  declared_finding_count: number;
}

export interface BatchEnvelope {
  schema_version: typeof SCHEMA_VERSION;
  scan: ScanMeta;
  batch: { index: number; count: number; finding_count: number };
  scanners: ScannerMeta[];
  findings: FindingRecord[];
}

/**
 * Split findings into batches of at most MAX_FINDINGS_PER_REQUEST (§4.1:
 * `batches_expected = max(1, ceil(total / batch_size))`).
 */
export function chunkFindings(
  findings: FindingRecord[],
  batchSize: number = MAX_FINDINGS_PER_REQUEST,
): FindingRecord[][] {
  const size = Math.max(1, Math.floor(batchSize));
  if (findings.length === 0) return [[]];
  const batches: FindingRecord[][] = [];
  for (let i = 0; i < findings.length; i += size) {
    batches.push(findings.slice(i, i + size));
  }
  return batches;
}

/** Build one envelope per batch, with scanner metadata repeated (§4.1). */
export function buildBatches(
  scan: Omit<ScanMeta, "batches_expected">,
  scanners: ScannerMeta[],
  findings: FindingRecord[],
  batchSize: number = MAX_FINDINGS_PER_REQUEST,
): BatchEnvelope[] {
  const chunks = chunkFindings(findings, batchSize);
  const declared: ScanMeta = { ...scan, batches_expected: chunks.length };
  return chunks.map((chunk, index) => ({
    schema_version: SCHEMA_VERSION,
    scan: declared,
    batch: { index, count: chunks.length, finding_count: chunk.length },
    scanners,
    findings: chunk,
  }));
}

/**
 * Normalise a path for fingerprinting/identity (§10.3): forward slashes,
 * no leading `./`, no trailing whitespace. Line numbers are excluded from
 * identity by design.
 */
export function normalisePath(path: string): string {
  return path
    .replace(/\\/g, "/")
    .replace(/^\.\//, "")
    .trim();
}

const SHA_PATTERN = /^[0-9a-f]{40}$/;

export function isCommitSha(value: string): boolean {
  return SHA_PATTERN.test(value);
}

/**
 * Path safety (§10.1 step 4): no absolute paths, no `..` segments, no NUL,
 * no backslashes. Returns an error string or null when safe.
 */
export function pathSafetyError(path: string): string | null {
  if (path.length === 0) return "empty path";
  if (path.includes("\0")) return "path contains NUL";
  if (path.includes("\\")) return "path contains backslash";
  if (path.startsWith("/")) return "absolute path";
  if (/^[A-Za-z]:/.test(path)) return "absolute path";
  if (path.split("/").some((segment) => segment === "..")) {
    return "path contains .. segment";
  }
  return null;
}
