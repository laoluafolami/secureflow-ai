/**
 * Preview data for the dashboard (dashboard UI task).
 *
 * This is illustrative fixture data, not customer data and not a database
 * projection. It exists because Phase 1 has no repositories, scans or findings
 * tables yet; every screen that renders it says so. Do not derive decisions from
 * these numbers, and do not treat any value here as persisted state.
 *
 * Names are deliberately synthetic (`example-*`) and there are no author names,
 * customer names or secrets.
 */

export type Severity = "critical" | "high" | "medium" | "low";
export type FindingStatus = "open" | "acknowledged" | "resolved";
export type ScannerName = "Gitleaks" | "Semgrep" | "Trivy" | "Checkov";
export type ScanStatus = "passed" | "failed" | "running" | "queued";
export type TaskStatus = "in_progress" | "open" | "blocked" | "resolved";

export interface Repository {
  readonly id: string;
  readonly name: string;
  readonly branch: string;
  readonly language: string;
  readonly lastScan: string;
  readonly scanStatus: ScanStatus;
  readonly openFindings: number;
  readonly severity: Readonly<Record<Severity, number>>;
  readonly connection: "connected";
}

export interface Finding {
  readonly id: string;
  readonly title: string;
  readonly severity: Severity;
  readonly scanner: ScannerName;
  readonly repository: string;
  readonly branch: string;
  readonly file: string;
  readonly line: number;
  readonly rule: string;
  readonly cwe?: string;
  readonly status: FindingStatus;
  readonly detected: string;
  readonly detectedAt: string;
  readonly description: string;
  readonly impact: string;
  readonly remediation: readonly string[];
  readonly references: readonly string[];
}

export interface ScanRun {
  readonly id: string;
  readonly repository: string;
  readonly branch: string;
  readonly commit: string;
  readonly trigger: "push" | "pull_request" | "schedule" | "manual";
  readonly status: ScanStatus;
  readonly started: string;
  readonly durationSeconds: number;
  readonly findings: number;
  readonly delta: number;
  readonly scanners: readonly {
    readonly name: ScannerName;
    readonly status: "passed" | "failed" | "skipped";
    readonly findings: number;
    readonly seconds: number;
  }[];
}

export interface SecurityEvent {
  readonly id: string;
  readonly at: string;
  readonly kind: "finding" | "scan" | "policy" | "access";
  readonly title: string;
  readonly detail: string;
  readonly severity: Severity | "info" | "success";
}

export interface RemediationTask {
  readonly id: string;
  readonly findingId: string;
  readonly title: string;
  readonly severity: Severity;
  readonly repository: string;
  readonly owner: string;
  readonly status: TaskStatus;
  readonly progress: number;
  readonly due: string;
  readonly recommendation: string;
}

export interface TrendPoint {
  readonly label: string;
  readonly critical: number;
  readonly high: number;
  readonly total: number;
}

export const previewRepositories: readonly Repository[] = [
  {
    id: "repo-1",
    name: "example-api",
    branch: "main",
    language: "TypeScript",
    lastScan: "18 minutes ago",
    scanStatus: "passed",
    openFindings: 9,
    severity: { critical: 2, high: 3, medium: 3, low: 1 },
    connection: "connected",
  },
  {
    id: "repo-2",
    name: "example-web",
    branch: "main",
    language: "TypeScript",
    lastScan: "42 minutes ago",
    scanStatus: "failed",
    openFindings: 6,
    severity: { critical: 1, high: 2, medium: 2, low: 1 },
    connection: "connected",
  },
  {
    id: "repo-3",
    name: "example-infra",
    branch: "release",
    language: "HCL",
    lastScan: "3 hours ago",
    scanStatus: "passed",
    openFindings: 4,
    severity: { critical: 0, high: 2, medium: 1, low: 1 },
    connection: "connected",
  },
  {
    id: "repo-4",
    name: "example-mobile",
    branch: "develop",
    language: "Kotlin",
    lastScan: "Running",
    scanStatus: "running",
    openFindings: 3,
    severity: { critical: 0, high: 1, medium: 1, low: 1 },
    connection: "connected",
  },
];

export const previewFindings: readonly Finding[] = [
  {
    id: "SF-1042",
    title: "Hardcoded deploy token in workflow script",
    severity: "critical",
    scanner: "Gitleaks",
    repository: "example-api",
    branch: "main",
    file: ".github/workflows/deploy.yml",
    line: 47,
    rule: "generic-api-key",
    status: "open",
    detected: "18 minutes ago",
    detectedAt: "Run 1",
    description:
      "A long-lived deployment token is committed in plain text in a workflow step. Anyone with repository read access can use it to publish artifacts.",
    impact: "Credential exposure can lead to unauthorised deployments and supply-chain tampering.",
    remediation: [
      "Revoke the exposed token in the provider console.",
      "Move the value to a repository secret and reference it as ${{ secrets.DEPLOY_TOKEN }}.",
      "Rotate the credential and audit deployment logs for use after exposure.",
      "Add a Gitleaks pre-commit hook to catch future commits.",
    ],
    references: ["CWE-798", "Gitleaks generic-api-key"],
  },
  {
    id: "SF-1041",
    title: "SQL constructed from request query string",
    severity: "critical",
    scanner: "Semgrep",
    repository: "example-api",
    branch: "main",
    file: "src/routes/reports.ts",
    line: 112,
    rule: "typescript.express.sql-injection",
    cwe: "CWE-89",
    status: "open",
    detected: "18 minutes ago",
    detectedAt: "Run 1",
    description:
      "A query string parameter is concatenated into a raw SQL statement instead of being bound as a parameter.",
    impact: "An unauthenticated caller could read or modify records outside their tenant.",
    remediation: [
      "Replace the concatenation with a parameterised query.",
      "Restrict the report endpoint to authenticated members.",
      "Add a regression test that attempts a quote-bearing parameter.",
    ],
    references: ["CWE-89", "Semgrep sql-injection"],
  },
  {
    id: "SF-1039",
    title: "Container image runs as root with writable filesystem",
    severity: "high",
    scanner: "Trivy",
    repository: "example-web",
    branch: "main",
    file: "Dockerfile",
    line: 23,
    rule: "DS002",
    status: "acknowledged",
    detected: "42 minutes ago",
    detectedAt: "Run 2",
    description:
      "The runtime stage has no USER directive and keeps the filesystem writable, so a compromised process runs with root privileges.",
    impact: "Privilege escalation after a container compromise, and easier persistence.",
    remediation: [
      "Add a non-root USER to the runtime stage.",
      "Set readOnlyRootFilesystem: true and mount writable paths explicitly.",
      "Drop unnecessary Linux capabilities at the pod level.",
    ],
    references: ["Trivy DS002"],
  },
  {
    id: "SF-1038",
    title: "Public S3 bucket policy allows listing",
    severity: "critical",
    scanner: "Checkov",
    repository: "example-infra",
    branch: "release",
    file: "modules/storage/main.tf",
    line: 64,
    rule: "CKV_AWS_20",
    status: "open",
    detected: "3 hours ago",
    detectedAt: "Run 3",
    description:
      "The bucket ACL is private but the policy grants s3:ListBucket to a wildcard principal.",
    impact: "Object names and prefixes become enumerable by anyone on the internet.",
    remediation: [
      "Remove the wildcard principal and scope the grant to the application role.",
      "Enable Block Public Access at the account level.",
      "Re-run Checkov in the pull request pipeline.",
    ],
    references: ["CKV_AWS_20", "AWS S3 Block Public Access"],
  },
  {
    id: "SF-1037",
    title: "Dependency with known remote-code-execution advisory",
    severity: "high",
    scanner: "Trivy",
    repository: "example-api",
    branch: "main",
    file: "package-lock.json",
    line: 2140,
    rule: "CVE-2024-21538",
    status: "open",
    detected: "18 minutes ago",
    detectedAt: "Run 1",
    description:
      "A transitive dependency pins a version with a published RCE advisory. The advisory lists a patched minor release.",
    impact: "Remote code execution if attacker-controlled input reaches the vulnerable parser.",
    remediation: [
      "Upgrade the parent package to a release that resolves the advisory.",
      "Run the dependency audit in CI and fail on high or critical advisories.",
      "Confirm no direct import of the vulnerable subpath remains.",
    ],
    references: ["CVE-2024-21538"],
  },
  {
    id: "SF-1035",
    title: "Missing authorisation check on export endpoint",
    severity: "high",
    scanner: "Semgrep",
    repository: "example-web",
    branch: "main",
    file: "src/api/export.ts",
    line: 58,
    rule: "typescript.express.missing-auth",
    cwe: "CWE-862",
    status: "open",
    detected: "42 minutes ago",
    detectedAt: "Run 2",
    description:
      "The export handler reads the session but never verifies that the caller owns the requested resource id.",
    impact: "Any signed-in account could export another account's data.",
    remediation: [
      "Check ownership before serialising the resource.",
      "Rely on row-level filtering for the query, not a frontend guard.",
      "Add a negative test using a second account.",
    ],
    references: ["CWE-862"],
  },
  {
    id: "SF-1033",
    title: "Debug logging includes authorization headers",
    severity: "medium",
    scanner: "Semgrep",
    repository: "example-api",
    branch: "main",
    file: "src/lib/http.ts",
    line: 31,
    rule: "typescript.lang.security.audit.logger",
    status: "open",
    detected: "18 minutes ago",
    detectedAt: "Run 1",
    description:
      "The request logger serialises all headers when debug mode is enabled, including bearer tokens.",
    impact: "Tokens can leak into log aggregation and support tooling.",
    remediation: [
      "Redact authorization and cookie headers in the logger.",
      "Disable header logging in production entirely.",
      "Purge recent logs that may contain tokens.",
    ],
    references: ["CWE-532"],
  },
  {
    id: "SF-1031",
    title: "Wildcard IAM action in deployment role",
    severity: "medium",
    scanner: "Checkov",
    repository: "example-infra",
    branch: "release",
    file: "iam/deploy-role.tf",
    line: 19,
    rule: "CKV_AWS_111",
    status: "acknowledged",
    detected: "3 hours ago",
    detectedAt: "Run 3",
    description: "The deployment role allows Action: \"*\" on Resource: \"*\".",
    impact: "A compromised pipeline can modify any resource in the account.",
    remediation: [
      "Replace the wildcard with the explicit actions the deployment needs.",
      "Scope resources to the deployment prefix.",
      "Record the exception in the policy baseline if a wildcard remains necessary.",
    ],
    references: ["CKV_AWS_111"],
  },
  {
    id: "SF-1029",
    title: "Permissive CORS origin on API gateway",
    severity: "medium",
    scanner: "Semgrep",
    repository: "example-web",
    branch: "main",
    file: "src/server/cors.ts",
    line: 12,
    rule: "typescript.express.cors-wildcard",
    status: "resolved",
    detected: "1 day ago",
    detectedAt: "Run 4",
    description: "The gateway reflects any origin when credentials are enabled.",
    impact: "Cross-site requests could read authenticated responses.",
    remediation: [
      "Allow only the known dashboard origins.",
      "Do not combine wildcard origins with credentials.",
    ],
    references: ["CWE-942"],
  },
  {
    id: "SF-1027",
    title: "TLS certificate validity exceeds policy",
    severity: "low",
    scanner: "Checkov",
    repository: "example-infra",
    branch: "release",
    file: "modules/edge/main.tf",
    line: 88,
    rule: "CKV_AWS_45",
    status: "open",
    detected: "3 hours ago",
    detectedAt: "Run 3",
    description: "The edge certificate is requested with a 398-day lifetime.",
    impact: "Long-lived certificates increase the window for key compromise.",
    remediation: ["Request a 90-day certificate and enable automated renewal."],
    references: ["CKV_AWS_45"],
  },
  {
    id: "SF-1024",
    title: "Outdated base image layer",
    severity: "low",
    scanner: "Trivy",
    repository: "example-mobile",
    branch: "develop",
    file: "docker/android-build.Dockerfile",
    line: 4,
    rule: "ubuntu:20.04",
    status: "open",
    detected: "Running",
    detectedAt: "Run 5",
    description: "The build image pins an end-of-standard-support Ubuntu release.",
    impact: "Unpatched system packages in the build environment.",
    remediation: ["Move the build image to a supported LTS tag.", "Rebuild and re-scan."],
    references: ["Trivy OS packages"],
  },
  {
    id: "SF-1022",
    title: "Missing container health probe",
    severity: "low",
    scanner: "Checkov",
    repository: "example-web",
    branch: "main",
    file: "k8s/deployment.yaml",
    line: 36,
    rule: "CKV_K8S_8",
    status: "resolved",
    detected: "2 days ago",
    detectedAt: "Run 6",
    description: "The deployment defines no liveness probe.",
    impact: "Failed containers keep serving traffic instead of restarting.",
    remediation: ["Add liveness and readiness probes with conservative thresholds."],
    references: ["CKV_K8S_8"],
  },
];

export const previewScans: readonly ScanRun[] = [
  {
    id: "SC-2041",
    repository: "example-api",
    branch: "main",
    commit: "9f2c1ab",
    trigger: "push",
    status: "passed",
    started: "18 minutes ago",
    durationSeconds: 74,
    findings: 9,
    delta: -3,
    scanners: [
      { name: "Gitleaks", status: "passed", findings: 1, seconds: 9 },
      { name: "Semgrep", status: "passed", findings: 5, seconds: 28 },
      { name: "Trivy", status: "passed", findings: 2, seconds: 22 },
      { name: "Checkov", status: "passed", findings: 1, seconds: 15 },
    ],
  },
  {
    id: "SC-2040",
    repository: "example-web",
    branch: "main",
    commit: "4de88c7",
    trigger: "pull_request",
    status: "failed",
    started: "42 minutes ago",
    durationSeconds: 96,
    findings: 6,
    delta: 2,
    scanners: [
      { name: "Gitleaks", status: "passed", findings: 0, seconds: 8 },
      { name: "Semgrep", status: "passed", findings: 3, seconds: 34 },
      { name: "Trivy", status: "passed", findings: 2, seconds: 31 },
      { name: "Checkov", status: "failed", findings: 1, seconds: 23 },
    ],
  },
  {
    id: "SC-2039",
    repository: "example-infra",
    branch: "release",
    commit: "1b90ee4",
    trigger: "push",
    status: "passed",
    started: "3 hours ago",
    durationSeconds: 61,
    findings: 4,
    delta: 0,
    scanners: [
      { name: "Gitleaks", status: "passed", findings: 0, seconds: 6 },
      { name: "Semgrep", status: "skipped", findings: 0, seconds: 0 },
      { name: "Trivy", status: "passed", findings: 1, seconds: 18 },
      { name: "Checkov", status: "passed", findings: 3, seconds: 37 },
    ],
  },
  {
    id: "SC-2038",
    repository: "example-mobile",
    branch: "develop",
    commit: "7ac0321",
    trigger: "manual",
    status: "running",
    started: "4 minutes ago",
    durationSeconds: 0,
    findings: 0,
    delta: 0,
    scanners: [
      { name: "Gitleaks", status: "passed", findings: 0, seconds: 7 },
      { name: "Semgrep", status: "failed", findings: 0, seconds: 0 },
      { name: "Trivy", status: "passed", findings: 0, seconds: 11 },
      { name: "Checkov", status: "passed", findings: 0, seconds: 0 },
    ],
  },
  {
    id: "SC-2036",
    repository: "example-api",
    branch: "main",
    commit: "c01d7f3",
    trigger: "schedule",
    status: "passed",
    started: "1 day ago",
    durationSeconds: 69,
    findings: 12,
    delta: 1,
    scanners: [
      { name: "Gitleaks", status: "passed", findings: 2, seconds: 8 },
      { name: "Semgrep", status: "passed", findings: 6, seconds: 26 },
      { name: "Trivy", status: "passed", findings: 3, seconds: 21 },
      { name: "Checkov", status: "passed", findings: 1, seconds: 14 },
    ],
  },
  {
    id: "SC-2034",
    repository: "example-web",
    branch: "main",
    commit: "77a1b09",
    trigger: "push",
    status: "passed",
    started: "1 day ago",
    durationSeconds: 88,
    findings: 9,
    delta: -1,
    scanners: [
      { name: "Gitleaks", status: "passed", findings: 0, seconds: 9 },
      { name: "Semgrep", status: "passed", findings: 5, seconds: 33 },
      { name: "Trivy", status: "passed", findings: 3, seconds: 29 },
      { name: "Checkov", status: "passed", findings: 1, seconds: 17 },
    ],
  },
];

export const previewEvents: readonly SecurityEvent[] = [
  {
    id: "ev-1",
    at: "18 min ago",
    kind: "scan",
    title: "Scan completed on example-api",
    detail: "9 findings, 3 fewer than the previous run",
    severity: "success",
  },
  {
    id: "ev-2",
    at: "18 min ago",
    kind: "finding",
    title: "New critical finding",
    detail: "Hardcoded deploy token in .github/workflows/deploy.yml",
    severity: "critical",
  },
  {
    id: "ev-3",
    at: "42 min ago",
    kind: "policy",
    title: "Pull request blocked by policy",
    detail: "example-web #482 — critical findings present",
    severity: "high",
  },
  {
    id: "ev-4",
    at: "3 hours ago",
    kind: "scan",
    title: "Scan completed on example-infra",
    detail: "4 findings, unchanged from the previous run",
    severity: "info",
  },
  {
    id: "ev-5",
    at: "4 hours ago",
    kind: "access",
    title: "Ingest token rotated",
    detail: "example-api pipeline token replaced by an administrator",
    severity: "info",
  },
  {
    id: "ev-6",
    at: "1 day ago",
    kind: "finding",
    title: "Finding resolved",
    detail: "Permissive CORS origin on API gateway",
    severity: "success",
  },
];

export const previewTasks: readonly RemediationTask[] = [
  {
    id: "RT-301",
    findingId: "SF-1042",
    title: "Rotate and move the deploy token into repository secrets",
    severity: "critical",
    repository: "example-api",
    owner: "Platform team",
    status: "in_progress",
    progress: 60,
    due: "Today",
    recommendation: "Revoke the exposed token before the next deployment window.",
  },
  {
    id: "RT-302",
    findingId: "SF-1041",
    title: "Parameterise the reports query",
    severity: "critical",
    repository: "example-api",
    owner: "API team",
    status: "open",
    progress: 0,
    due: "Tomorrow",
    recommendation: "Replace string concatenation with bound parameters and add a regression test.",
  },
  {
    id: "RT-303",
    findingId: "SF-1038",
    title: "Remove the public list grant from the storage bucket",
    severity: "critical",
    repository: "example-infra",
    owner: "Platform team",
    status: "blocked",
    progress: 25,
    due: "Overdue by 1 day",
    recommendation: "Blocked on the account-level public access baseline.",
  },
  {
    id: "RT-304",
    findingId: "SF-1037",
    title: "Upgrade the parser dependency past the advisory",
    severity: "high",
    repository: "example-api",
    owner: "API team",
    status: "in_progress",
    progress: 45,
    due: "In 3 days",
    recommendation: "Upgrade the parent package and re-run the dependency audit.",
  },
  {
    id: "RT-305",
    findingId: "SF-1035",
    title: "Add ownership check to the export handler",
    severity: "high",
    repository: "example-web",
    owner: "Web team",
    status: "open",
    progress: 0,
    due: "In 4 days",
    recommendation: "Verify resource ownership inside the query, not in the component.",
  },
  {
    id: "RT-306",
    findingId: "SF-1029",
    title: "Restrict gateway origins",
    severity: "medium",
    repository: "example-web",
    owner: "Web team",
    status: "resolved",
    progress: 100,
    due: "Completed",
    recommendation: "Closed after the origin allowlist shipped.",
  },
];

export const previewTrend: readonly TrendPoint[] = [
  { label: "27 Nov", critical: 4, high: 7, total: 24 },
  { label: "28 Nov", critical: 4, high: 8, total: 26 },
  { label: "29 Nov", critical: 5, high: 8, total: 27 },
  { label: "30 Nov", critical: 4, high: 7, total: 25 },
  { label: "1 Dec", critical: 5, high: 6, total: 23 },
  { label: "2 Dec", critical: 4, high: 6, total: 22 },
  { label: "3 Dec", critical: 4, high: 5, total: 21 },
  { label: "4 Dec", critical: 3, high: 5, total: 20 },
  { label: "5 Dec", critical: 3, high: 5, total: 21 },
  { label: "6 Dec", critical: 3, high: 6, total: 22 },
  { label: "7 Dec", critical: 4, high: 5, total: 21 },
  { label: "8 Dec", critical: 3, high: 4, total: 19 },
  { label: "9 Dec", critical: 3, high: 4, total: 18 },
  { label: "10 Dec", critical: 3, high: 4, total: 17 },
];

export const severityOrder: readonly Severity[] = ["critical", "high", "medium", "low"];

export const severityLabels: Readonly<Record<Severity, string>> = {
  critical: "Critical",
  high: "High",
  medium: "Medium",
  low: "Low",
};

/** Open (non-resolved) findings, the basis for every count on the dashboard. */
export const openFindings: readonly Finding[] = previewFindings.filter(
  (finding) => finding.status !== "resolved",
);

export function severityTotals(
  findings: readonly Finding[] = openFindings,
): Readonly<Record<Severity, number>> {
  const totals: Record<Severity, number> = { critical: 0, high: 0, medium: 0, low: 0 };

  for (const finding of findings) {
    totals[finding.severity] += 1;
  }

  return totals;
}

/**
 * Illustrative posture score: 100 minus a weighted count of open findings.
 * Deterministic, and labelled as preview data wherever it is shown.
 */
export function postureScore(findings: readonly Finding[] = openFindings): number {
  const totals = severityTotals(findings);
  const penalty = totals.critical * 5 + totals.high * 2 + totals.medium * 0.5 + totals.low * 0.1;

  return Math.max(0, Math.round(100 - penalty));
}

export function postureLabel(score: number): string {
  if (score >= 85) return "Strong";
  if (score >= 70) return "Needs attention";
  if (score >= 50) return "At risk";
  return "Critical";
}

export type SeverityFilter = Severity | "all";

export function filterFindings(
  findings: readonly Finding[],
  filter: { readonly severity: SeverityFilter; readonly query: string },
): readonly Finding[] {
  const query = filter.query.trim().toLowerCase();

  return findings.filter((finding) => {
    if (filter.severity !== "all" && finding.severity !== filter.severity) {
      return false;
    }
    if (query.length === 0) {
      return true;
    }
    return [
      finding.id,
      finding.title,
      finding.repository,
      finding.scanner,
      finding.rule,
      finding.file,
      finding.status,
    ]
      .join(" ")
      .toLowerCase()
      .includes(query);
  });
}
