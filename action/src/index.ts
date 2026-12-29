/**
 * SecureFlow scan action (architecture v3.2 §4, §9.3, §10.2).
 *
 * Runs scanners on the customer's runner, normalises their output with the
 * shared adapters, redacts free-text fields on-runner (raw output never
 * leaves the runner), exchanges the GitHub OIDC token for a scoped ingest
 * JWT, and POSTs batches to ingest-scan. Retry policy per §3.3: 422/409 fail
 * immediately; 429/504/546/5xx retry with backoff.
 */
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, existsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import {
  buildBatches,
  isCommitSha,
  type FindingRecord,
  type ScanMeta,
  type ScannerMeta,
} from "../../supabase/functions/_shared/schema/envelope.ts";
import { normaliseGitleaks } from "../../supabase/functions/_shared/scanners/gitleaks.ts";
import { normaliseSemgrep } from "../../supabase/functions/_shared/scanners/semgrep.ts";
import { redactFindings } from "../../supabase/functions/_shared/redaction.ts";
import {
  evaluatePolicy,
  parsePolicy,
  type SecurityPolicy,
} from "../../supabase/functions/_shared/policy/evaluator.ts";
import { findingsToSarif } from "../../supabase/functions/_shared/policy/sarif.ts";

const execFileAsync = promisify(execFile);
const INGEST_AUDIENCE = "secureflow-ingest";
const RETRYABLE_STATUSES = new Set([429, 500, 502, 503, 504, 546]);
const MAX_ATTEMPTS = 3;

function getInput(name: string, fallback = ""): string {
  const key = `INPUT_${name.toUpperCase().replace(/ /g, "_")}`;
  return (process.env[key] ?? fallback).trim();
}

function log(message: string): void {
  process.stdout.write(`${message}\n`);
}

function fail(message: string): never {
  process.stdout.write(`::error::SecureFlow: ${message}\n`);
  process.exit(1);
}

function sha256Hex(value: string): string {
  return `sha256:${createHash("sha256").update(value).digest("hex")}`;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

type ScanEvent = ScanMeta["event"];
const KNOWN_EVENTS: ReadonlySet<string> = new Set([
  "push",
  "pull_request",
  "schedule",
  "workflow_dispatch",
]);

/** Build scan metadata from the standard GitHub Actions environment. */
export function buildScanMeta(
  env: NodeJS.ProcessEnv,
  actionVersion: string,
  startedAt: string,
  completedAt: string,
): Omit<ScanMeta, "batches_expected"> {
  const sha = env.GITHUB_SHA ?? "";
  if (!isCommitSha(sha)) {
    throw new Error(`GITHUB_SHA is not a 40-hex commit SHA: ${sha || "(empty)"}`);
  }
  const rawEvent = env.GITHUB_EVENT_NAME ?? "";
  const event: ScanEvent = KNOWN_EVENTS.has(rawEvent)
    ? (rawEvent as ScanEvent)
    : "workflow_dispatch";
  const runId = env.GITHUB_RUN_ID ?? "unknown";
  const attempt = env.GITHUB_RUN_ATTEMPT ?? "1";
  return {
    external_id: `${runId}:${attempt}`,
    commit_sha: sha,
    ref: env.GITHUB_REF ?? "",
    event,
    started_at: startedAt,
    completed_at: completedAt,
    action_version: actionVersion,
    runner_os: env.RUNNER_OS ?? `${process.platform}`,
  };
}

async function toolVersion(binary: string, args: string[]): Promise<string> {
  try {
    const { stdout } = await execFileAsync(binary, args, { timeout: 30_000 });
    const first = stdout.split("\n")[0]?.trim() ?? "";
    return first || "unknown";
  } catch {
    return "unknown";
  }
}

interface ScannerOutcome {
  meta: ScannerMeta;
  findings: FindingRecord[];
}

async function runGitleaks(workspace: string, tmp: string): Promise<ScannerOutcome> {
  const version = await toolVersion("gitleaks", ["version"]);
  const report = join(tmp, "gitleaks.json");
  const configHash = sha256Hex("gitleaks:detect --redact --report-format json");
  try {
    await execFileAsync("gitleaks", [
      "detect",
      "--source",
      workspace,
      "--redact",
      "--report-format",
      "json",
      "--report-path",
      report,
      "--exit-code",
      "0",
    ], { timeout: 10 * 60_000, maxBuffer: 64 * 1024 * 1024 });
  } catch {
    return {
      meta: { scanner_id: "gitleaks", status: "failed", tool_version: version, config_hash: configHash, truncated: false, declared_finding_count: 0 },
      findings: [],
    };
  }
  if (!existsSync(report)) {
    return {
      meta: { scanner_id: "gitleaks", status: "failed", tool_version: version, config_hash: configHash, truncated: false, declared_finding_count: 0 },
      findings: [],
    };
  }
  const raw = JSON.parse(readFileSync(report, "utf8")) as unknown;
  const findings = normaliseGitleaks(raw as Parameters<typeof normaliseGitleaks>[0]);
  return {
    meta: { scanner_id: "gitleaks", status: "complete", tool_version: version, config_hash: configHash, truncated: false, declared_finding_count: findings.length },
    findings,
  };
}

async function runSemgrep(workspace: string, tmp: string, config: string): Promise<ScannerOutcome> {
  const version = await toolVersion("semgrep", ["--version"]);
  const report = join(tmp, "semgrep.json");
  const configHash = sha256Hex(`semgrep:scan --config ${config}`);
  try {
    await execFileAsync("semgrep", [
      "scan",
      "--json",
      "--output",
      report,
      "--config",
      config,
      workspace,
    ], { timeout: 15 * 60_000, maxBuffer: 128 * 1024 * 1024 });
  } catch {
    // Semgrep exits non-zero on findings in some modes; a report file is
    // the source of truth. No report means the scanner itself failed.
    if (!existsSync(report)) {
      return {
        meta: { scanner_id: "semgrep", status: "failed", tool_version: version, config_hash: configHash, truncated: false, declared_finding_count: 0 },
        findings: [],
      };
    }
  }
  const raw = JSON.parse(readFileSync(report, "utf8")) as unknown;
  const findings = normaliseSemgrep(raw as Parameters<typeof normaliseSemgrep>[0]);
  return {
    meta: { scanner_id: "semgrep", status: "complete", tool_version: version, config_hash: configHash, truncated: false, declared_finding_count: findings.length },
    findings,
  };
}

async function fetchWithRetry(url: string, init: RequestInit): Promise<Response> {
  let lastError: unknown = null;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const res = await fetch(url, init);
      if (!RETRYABLE_STATUSES.has(res.status) || attempt === MAX_ATTEMPTS) {
        return res;
      }
      log(`SecureFlow: ${res.status} from ingest endpoint, retrying (${attempt}/${MAX_ATTEMPTS})`);
    } catch (err) {
      lastError = err;
      if (attempt === MAX_ATTEMPTS) throw err;
    }
    await sleep(1000 * 2 ** (attempt - 1));
  }
  throw lastError ?? new Error("request failed");
}

async function exchangeOidcToken(supabaseUrl: string): Promise<{ token: string; batchSize?: number }> {
  const requestUrl = process.env.ACTIONS_ID_TOKEN_REQUEST_URL;
  const requestToken = process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
  if (!requestUrl || !requestToken) {
    fail("OIDC unavailable: grant `id-token: write` permission to this job.");
  }
  const sep = requestUrl.includes("?") ? "&" : "?";
  const tokenRes = await fetch(`${requestUrl}${sep}audience=${INGEST_AUDIENCE}`, {
    headers: { Authorization: `Bearer ${requestToken}` },
  });
  if (!tokenRes.ok) fail(`OIDC token request failed: ${tokenRes.status}`);
  const oidc = (await tokenRes.json()) as { value?: string };
  if (!oidc.value) fail("OIDC token request returned no token.");

  const res = await fetchWithRetry(`${supabaseUrl}/functions/v1/ingest-token`, {
    method: "POST",
    headers: { Authorization: `Bearer ${oidc.value}`, "Content-Type": "application/json" },
    body: "{}",
  });
  if (res.status === 401) fail("SecureFlow rejected the OIDC token (401). Is this repository linked to a SecureFlow project?");
  if (!res.ok) fail(`ingest-token exchange failed: ${res.status} ${await res.text()}`);
  const body = (await res.json()) as { access_token?: string; batch_size?: number };
  if (!body.access_token) fail("ingest-token exchange returned no access_token.");
  return { token: body.access_token, batchSize: body.batch_size };
}

async function postBatch(url: string, token: string, envelope: unknown, index: number): Promise<void> {
  const res = await fetchWithRetry(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(envelope),
  });
  if (res.status === 422) {
    fail(`ingest-scan rejected batch ${index} (422): ${await res.text()}`);
  }
  if (res.status === 409) {
    fail(`ingest-scan conflict on batch ${index} (409): same external_id, different content.`);
  }
  if (!res.ok) {
    fail(`ingest-scan batch ${index} failed: ${res.status} ${await res.text()}`);
  }
  log(`SecureFlow: batch ${index} ingested (${res.status}).`);
}

export async function main(): Promise<void> {
  const startedAt = new Date().toISOString();
  const supabaseUrl = getInput("supabase_url");
  if (!supabaseUrl) fail("input `supabase_url` is required.");
  const scannersInput = getInput("scanners", "gitleaks,semgrep");
  const selected = new Set(scannersInput.split(",").map((s) => s.trim()).filter(Boolean));
  const semgrepConfig = getInput("semgrep_config", "auto");
  const actionVersion = getInput("action_version", "0.1.0");
  const workspace = process.env.GITHUB_WORKSPACE ?? process.cwd();
  const tmp = mkdtempSync(join(tmpdir(), "secureflow-"));

  const outcomes: ScannerOutcome[] = [];
  if (selected.has("gitleaks")) outcomes.push(await runGitleaks(workspace, tmp));
  if (selected.has("semgrep")) outcomes.push(await runSemgrep(workspace, tmp, semgrepConfig));
  if (outcomes.length === 0) fail(`no recognised scanners selected: ${scannersInput}`);

  const findings = redactFindings(outcomes.flatMap((o) => o.findings));
  const scannerMeta = outcomes.map((o) => o.meta);
  for (const meta of scannerMeta) {
    log(`SecureFlow: ${meta.scanner_id} ${meta.status} tool=${meta.tool_version} findings=${meta.declared_finding_count}`);
  }
  if (scannerMeta.every((m) => m.status === "failed")) {
    // §4 gate exit codes: 0 pass, 1 policy failure, 2 scanner error.
    process.stdout.write("::error::SecureFlow: all scanners failed; see logs above.\n");
    process.exit(2);
  }

  const { token, batchSize } = await exchangeOidcToken(supabaseUrl.replace(/\/$/, ""));
  const scan = buildScanMeta(process.env, actionVersion, startedAt, new Date().toISOString());
  const batches = buildBatches(scan, scannerMeta, findings, batchSize);
  log(`SecureFlow: ingesting ${findings.length} findings in ${batches.length} batch(es).`);
  for (let i = 0; i < batches.length; i++) {
    await postBatch(`${supabaseUrl.replace(/\/$/, "")}/functions/v1/ingest-scan`, token, batches[i], i);
  }
  log("SecureFlow: scan ingestion complete.");

  // Phase 7 gate: evaluated locally on the (already redacted) findings, so
  // it survives a platform outage. Ingestion happens first so a failing
  // gate still leaves its evidence in the dashboard. A missing or invalid
  // bundle forces advisory (never blocks); enforcing failure exits 1.
  const sarifFile = getInput("sarif_file");
  if (sarifFile) {
    writeFileSync(sarifFile, JSON.stringify(findingsToSarif(findings, actionVersion), null, 2));
    log(`SecureFlow: SARIF written to ${sarifFile}.`);
  }
  let policy: SecurityPolicy | null = null;
  const policyJson = getInput("policy_json");
  if (policyJson) {
    try {
      policy = parsePolicy(JSON.parse(policyJson) as unknown);
    } catch (err) {
      log(`SecureFlow: invalid policy_json (${err instanceof Error ? err.message : String(err)}); forcing advisory.`);
    }
  }
  const verdict = evaluatePolicy(findings, policy);
  log(`SecureFlow: policy ${verdict.verdict} (${verdict.mode}): ${verdict.reason}. counts=${JSON.stringify(verdict.counts)}`);
  if (verdict.exitCode === 1) {
    process.stdout.write("::error::SecureFlow: policy gate failed (enforcing).\n");
    process.exit(1);
  }
}

if (typeof require !== "undefined" && require.main === module) {
  main().catch((err: unknown) => {
    fail(err instanceof Error ? err.message : String(err));
  });
}
