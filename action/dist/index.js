"use strict";
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/index.ts
var index_exports = {};
__export(index_exports, {
  buildScanMeta: () => buildScanMeta,
  main: () => main
});
module.exports = __toCommonJS(index_exports);
var import_node_child_process = require("node:child_process");
var import_node_crypto = require("node:crypto");
var import_node_fs = require("node:fs");
var import_node_os = require("node:os");
var import_node_path = require("node:path");
var import_node_util = require("node:util");

// ../supabase/functions/_shared/schema/envelope.ts
var SCHEMA_VERSION = 1;
var MAX_FINDINGS_PER_REQUEST = 250;
function chunkFindings(findings, batchSize = MAX_FINDINGS_PER_REQUEST) {
  const size = Math.max(1, Math.floor(batchSize));
  if (findings.length === 0) return [[]];
  const batches = [];
  for (let i = 0; i < findings.length; i += size) {
    batches.push(findings.slice(i, i + size));
  }
  return batches;
}
function buildBatches(scan, scanners, findings, batchSize = MAX_FINDINGS_PER_REQUEST) {
  const chunks = chunkFindings(findings, batchSize);
  const declared = { ...scan, batches_expected: chunks.length };
  return chunks.map((chunk, index) => ({
    schema_version: SCHEMA_VERSION,
    scan: declared,
    batch: { index, count: chunks.length, finding_count: chunk.length },
    scanners,
    findings: chunk
  }));
}
function normalisePath(path) {
  return path.replace(/\\/g, "/").replace(/^\.\//, "").trim();
}
var SHA_PATTERN = /^[0-9a-f]{40}$/;
function isCommitSha(value) {
  return SHA_PATTERN.test(value);
}

// ../supabase/functions/_shared/scanners/gitleaks.ts
function severityFor(ruleId) {
  const rule = ruleId.toLowerCase();
  if (rule.includes("private-key") || rule.includes("privatekey") || rule.includes("rsa") || rule.includes("openssh")) {
    return {
      severity: "critical",
      reason: "heuristic: private key material"
    };
  }
  if (rule.includes("aws") || rule.includes("gcp") || rule.includes("azure") || rule.includes("database") || rule.includes("postgres") || rule.includes("mysql") || rule.includes("mongodb")) {
    return {
      severity: "critical",
      reason: "heuristic: cloud root or database credential"
    };
  }
  if (rule.includes("api-key") || rule.includes("apikey") || rule.includes("token") || rule.includes("password") || rule.includes("secret")) {
    return {
      severity: "high",
      reason: "heuristic: API key / token / password"
    };
  }
  return { severity: "medium", reason: "heuristic: unclassified secret rule" };
}
function normaliseGitleaks(report) {
  const findings = [];
  for (const raw of report) {
    const ruleId = typeof raw.RuleID === "string" && raw.RuleID.length > 0 ? raw.RuleID : "unknown-rule";
    const path = typeof raw.File === "string" ? normalisePath(raw.File) : "";
    if (path.length === 0) continue;
    const { severity, reason } = severityFor(ruleId);
    const description = typeof raw.Description === "string" ? raw.Description : "Secret detected";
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
      identity_key: typeof raw.Fingerprint === "string" && raw.Fingerprint.length > 0 ? raw.Fingerprint : "file",
      fixable: false,
      package_ecosystem: null,
      package_name: null,
      package_version: null,
      references: []
    });
  }
  return findings;
}

// ../supabase/functions/_shared/scanners/semgrep.ts
function severityFor2(result) {
  const metaSeverity = result.extra?.metadata?.severity;
  if (typeof metaSeverity === "string" && metaSeverity.length > 0) {
    const v = metaSeverity.toLowerCase();
    if (v === "critical" || v === "high" || v === "medium" || v === "low") {
      return {
        severity: v,
        raw: metaSeverity,
        reason: "semgrep metadata.severity"
      };
    }
  }
  const extra = result.extra?.severity;
  if (typeof extra === "string" && extra.length > 0) {
    const v = extra.toUpperCase();
    if (v === "ERROR") {
      return { severity: "high", raw: extra, reason: "semgrep ERROR\u2192high" };
    }
    if (v === "WARNING") {
      return {
        severity: "medium",
        raw: extra,
        reason: "semgrep WARNING\u2192medium"
      };
    }
    if (v === "INFO") {
      return { severity: "low", raw: extra, reason: "semgrep INFO\u2192low" };
    }
    return {
      severity: "unknown",
      raw: extra,
      reason: "unrecognised semgrep severity"
    };
  }
  return {
    severity: "unknown",
    raw: null,
    reason: "semgrep emitted no severity"
  };
}
function normaliseSemgrep(report) {
  const findings = [];
  for (const result of report.results ?? []) {
    const ruleId = typeof result.check_id === "string" && result.check_id.length > 0 ? result.check_id : "unknown-rule";
    const path = typeof result.path === "string" ? normalisePath(result.path) : "";
    if (path.length === 0) continue;
    const { severity, raw, reason } = severityFor2(result);
    const category = typeof result.extra?.metadata?.category === "string" ? result.extra.metadata.category : "sast";
    const message = typeof result.extra?.message === "string" ? result.extra.message : ruleId;
    const fingerprint = result.extra?.fingerprint;
    findings.push({
      scanner_id: "semgrep",
      category,
      rule_id: ruleId,
      severity,
      raw_severity: raw,
      severity_reason: reason,
      path,
      start_line: typeof result.start?.line === "number" ? result.start.line : null,
      end_line: typeof result.end?.line === "number" ? result.end.line : null,
      message,
      identity_key: typeof fingerprint === "string" && fingerprint.length > 0 ? fingerprint : "file",
      fixable: false,
      package_ecosystem: null,
      package_name: null,
      package_version: null,
      references: Array.isArray(result.extra?.metadata?.references) ? result.extra.metadata.references.filter((r) => typeof r === "string") : []
    });
  }
  return findings;
}

// ../supabase/functions/_shared/redaction.ts
var REDACTED = "[REDACTED]";
var SECRET_PATTERNS = [
  { name: "private_key", pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  {
    name: "github_token",
    pattern: /\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9_]{20,}\b/
  },
  { name: "github_fine_grained", pattern: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/ },
  { name: "aws_access_key", pattern: /\b(AKIA|ASIA)[0-9A-Z]{16}\b/ },
  { name: "openai_key", pattern: /\bsk-[A-Za-z0-9_-]{16,}\b/ },
  { name: "slack_token", pattern: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/ },
  {
    name: "jwt",
    pattern: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/
  },
  {
    name: "url_credentials",
    pattern: /[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:[^\s/@]+@/i
  },
  {
    name: "connection_string",
    pattern: /\b(postgres(ql)?|mysql|mongodb(\+srv)?|redis|amqp):\/\/[^\s]+/i
  },
  {
    name: "generic_assignment",
    pattern: /\b(password|passwd|secret|api[_-]?key|token)\s*[:=]\s*(".*?"|'.*?'|[^\s]{8,})/i
  }
];
function findHighEntropyRun(value) {
  const runs = value.match(/[A-Za-z0-9_\-+/=]{20,}/g) ?? [];
  for (const run of runs) {
    if (/^[0-9a-f]{40}$/.test(run)) continue;
    const classes = /* @__PURE__ */ new Set();
    if (/[a-z]/.test(run)) classes.add("lower");
    if (/[A-Z]/.test(run)) classes.add("upper");
    if (/[0-9]/.test(run)) classes.add("digit");
    if (/[^A-Za-z0-9]/.test(run)) classes.add("symbol");
    if (classes.size >= 3) return run;
  }
  return null;
}
function redactValue(value) {
  let out = value.replace(
    /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
    REDACTED
  );
  for (const { pattern } of SECRET_PATTERNS) {
    out = out.replace(new RegExp(pattern.source, "gi"), (match) => {
      const assignment = match.match(/^([A-Za-z_ -]*[:=]\s*)/);
      if (assignment?.[1]) return assignment[1] + REDACTED;
      return REDACTED;
    });
  }
  const run = findHighEntropyRun(out);
  if (run !== null) out = out.split(run).join(REDACTED);
  return out;
}
function redactFinding(finding) {
  return {
    ...finding,
    message: redactValue(finding.message),
    severity_reason: redactValue(finding.severity_reason),
    package_name: finding.package_name === null ? null : redactValue(finding.package_name),
    references: finding.references.map((ref) => redactValue(ref))
  };
}
function redactFindings(findings) {
  return findings.map(redactFinding);
}

// ../supabase/functions/_shared/policy/evaluator.ts
var SEVERITY_FIELDS = [
  ["critical", "max_critical"],
  ["high", "max_high"],
  ["medium", "max_medium"],
  ["low", "max_low"]
];
function countBySeverity(findings) {
  const counts = {
    critical: 0,
    high: 0,
    medium: 0,
    low: 0,
    unknown: 0
  };
  for (const finding of findings) {
    const key = finding.severity in counts ? finding.severity : "unknown";
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}
function violationForBlocked(findings, blocked, pick, field) {
  if (!blocked || blocked.length === 0) return [];
  const blockedSet = new Set(blocked);
  const hits = findings.filter((f) => blockedSet.has(pick(f)));
  if (hits.length === 0) return [];
  return [{
    field,
    limit: blocked.join(","),
    actual: hits.length,
    detail: [...new Set(hits.map((f) => `${f.scanner_id}:${f.rule_id}`))].join(
      ", "
    )
  }];
}
function evaluatePolicy(findings, policy) {
  const counts = countBySeverity(findings);
  if (policy === null) {
    return {
      verdict: "pass",
      mode: "advisory",
      exitCode: 0,
      reason: "no policy bundle supplied; advisory by default",
      counts,
      violations: []
    };
  }
  const violations = [];
  for (const [severity, field] of SEVERITY_FIELDS) {
    const limit = policy.rules[field];
    const actual = counts[severity] ?? 0;
    if (typeof limit === "number" && actual > limit) {
      violations.push({
        field: `max_${severity}`,
        limit,
        actual
      });
    }
  }
  violations.push(
    ...violationForBlocked(
      findings,
      policy.rules.blocked_categories,
      (f) => f.category,
      "blocked_categories"
    ),
    ...violationForBlocked(
      findings,
      policy.rules.blocked_scanners,
      (f) => f.scanner_id,
      "blocked_scanners"
    )
  );
  const failed = violations.length > 0;
  const exitCode = failed && policy.mode === "enforcing" ? 1 : 0;
  return {
    verdict: failed ? "fail" : "pass",
    mode: policy.mode,
    exitCode,
    reason: failed ? `policy violations: ${violations.map((v) => v.field).join(", ")}` : "within policy limits",
    counts,
    violations
  };
}
function parsePolicy(input) {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new Error("policy must be a JSON object");
  }
  const raw = input;
  const mode = raw.mode === "enforcing" ? "enforcing" : "advisory";
  const rulesRaw = raw.rules ?? {};
  const rules = {};
  for (const field of [
    "max_critical",
    "max_high",
    "max_medium",
    "max_low"
  ]) {
    const value = rulesRaw[field];
    if (value === void 0 || value === null) continue;
    if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
      throw new Error(`${field} must be a non-negative integer`);
    }
    rules[field] = value;
  }
  for (const field of ["blocked_categories", "blocked_scanners"]) {
    const value = rulesRaw[field];
    if (value === void 0 || value === null) continue;
    if (!Array.isArray(value) || value.some((v) => typeof v !== "string")) {
      throw new Error(`${field} must be an array of strings`);
    }
    rules[field] = value;
  }
  return { mode, rules };
}

// ../supabase/functions/_shared/policy/sarif.ts
var LEVEL_BY_SEVERITY = {
  critical: "error",
  high: "error",
  medium: "warning",
  low: "note",
  unknown: "note"
};
function findingsToSarif(findings, toolVersion2 = "0.1.0") {
  const rules = /* @__PURE__ */ new Map();
  const results = [];
  for (const finding of findings) {
    const ruleId = `${finding.scanner_id}:${finding.rule_id}`;
    if (!rules.has(ruleId)) {
      rules.set(ruleId, {
        id: ruleId,
        name: finding.rule_id,
        shortDescription: {
          text: `${finding.category} (${finding.scanner_id})`
        },
        fullDescription: { text: finding.rule_id }
      });
    }
    const physical = {
      artifactLocation: { uri: finding.path ?? "" }
    };
    if (typeof finding.path !== "string" || finding.path.length === 0) {
      delete physical.artifactLocation;
    }
    results.push({
      ruleId,
      level: LEVEL_BY_SEVERITY[finding.severity] ?? "note",
      message: {
        text: finding.message ?? `${finding.category}: ${finding.rule_id}`
      },
      locations: [{ physicalLocation: physical }]
    });
  }
  return {
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    version: "2.1.0",
    runs: [{
      tool: {
        driver: {
          name: "SecureFlow",
          version: toolVersion2,
          informationUri: "",
          rules: [...rules.values()]
        }
      },
      results
    }]
  };
}

// src/index.ts
var execFileAsync = (0, import_node_util.promisify)(import_node_child_process.execFile);
var INGEST_AUDIENCE = "secureflow-ingest";
var RETRYABLE_STATUSES = /* @__PURE__ */ new Set([429, 500, 502, 503, 504, 546]);
var MAX_ATTEMPTS = 3;
function getInput(name, fallback = "") {
  const key = `INPUT_${name.toUpperCase().replace(/ /g, "_")}`;
  return (process.env[key] ?? fallback).trim();
}
function log(message) {
  process.stdout.write(`${message}
`);
}
function fail(message) {
  process.stdout.write(`::error::SecureFlow: ${message}
`);
  process.exit(1);
}
function sha256Hex(value) {
  return `sha256:${(0, import_node_crypto.createHash)("sha256").update(value).digest("hex")}`;
}
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
var KNOWN_EVENTS = /* @__PURE__ */ new Set([
  "push",
  "pull_request",
  "schedule",
  "workflow_dispatch"
]);
function buildScanMeta(env, actionVersion, startedAt, completedAt) {
  const sha = env.GITHUB_SHA ?? "";
  if (!isCommitSha(sha)) {
    throw new Error(`GITHUB_SHA is not a 40-hex commit SHA: ${sha || "(empty)"}`);
  }
  const rawEvent = env.GITHUB_EVENT_NAME ?? "";
  const event = KNOWN_EVENTS.has(rawEvent) ? rawEvent : "workflow_dispatch";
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
    runner_os: env.RUNNER_OS ?? `${process.platform}`
  };
}
async function toolVersion(binary, args) {
  try {
    const { stdout } = await execFileAsync(binary, args, { timeout: 3e4 });
    const first = stdout.split("\n")[0]?.trim() ?? "";
    return first || "unknown";
  } catch {
    return "unknown";
  }
}
async function runGitleaks(workspace, tmp) {
  const version = await toolVersion("gitleaks", ["version"]);
  const report = (0, import_node_path.join)(tmp, "gitleaks.json");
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
      "0"
    ], { timeout: 10 * 6e4, maxBuffer: 64 * 1024 * 1024 });
  } catch {
    return {
      meta: { scanner_id: "gitleaks", status: "failed", tool_version: version, config_hash: configHash, truncated: false, declared_finding_count: 0 },
      findings: []
    };
  }
  if (!(0, import_node_fs.existsSync)(report)) {
    return {
      meta: { scanner_id: "gitleaks", status: "failed", tool_version: version, config_hash: configHash, truncated: false, declared_finding_count: 0 },
      findings: []
    };
  }
  const raw = JSON.parse((0, import_node_fs.readFileSync)(report, "utf8"));
  const findings = normaliseGitleaks(raw);
  return {
    meta: { scanner_id: "gitleaks", status: "complete", tool_version: version, config_hash: configHash, truncated: false, declared_finding_count: findings.length },
    findings
  };
}
async function runSemgrep(workspace, tmp, config) {
  const version = await toolVersion("semgrep", ["--version"]);
  const report = (0, import_node_path.join)(tmp, "semgrep.json");
  const configHash = sha256Hex(`semgrep:scan --config ${config}`);
  try {
    await execFileAsync("semgrep", [
      "scan",
      "--json",
      "--output",
      report,
      "--config",
      config,
      workspace
    ], { timeout: 15 * 6e4, maxBuffer: 128 * 1024 * 1024 });
  } catch {
    if (!(0, import_node_fs.existsSync)(report)) {
      return {
        meta: { scanner_id: "semgrep", status: "failed", tool_version: version, config_hash: configHash, truncated: false, declared_finding_count: 0 },
        findings: []
      };
    }
  }
  const raw = JSON.parse((0, import_node_fs.readFileSync)(report, "utf8"));
  const findings = normaliseSemgrep(raw);
  return {
    meta: { scanner_id: "semgrep", status: "complete", tool_version: version, config_hash: configHash, truncated: false, declared_finding_count: findings.length },
    findings
  };
}
async function fetchWithRetry(url, init) {
  let lastError = null;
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
    await sleep(1e3 * 2 ** (attempt - 1));
  }
  throw lastError ?? new Error("request failed");
}
async function exchangeOidcToken(supabaseUrl) {
  const requestUrl = process.env.ACTIONS_ID_TOKEN_REQUEST_URL;
  const requestToken = process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
  if (!requestUrl || !requestToken) {
    fail("OIDC unavailable: grant `id-token: write` permission to this job.");
  }
  const sep = requestUrl.includes("?") ? "&" : "?";
  const tokenRes = await fetch(`${requestUrl}${sep}audience=${INGEST_AUDIENCE}`, {
    headers: { Authorization: `Bearer ${requestToken}` }
  });
  if (!tokenRes.ok) fail(`OIDC token request failed: ${tokenRes.status}`);
  const oidc = await tokenRes.json();
  if (!oidc.value) fail("OIDC token request returned no token.");
  const res = await fetchWithRetry(`${supabaseUrl}/functions/v1/ingest-token`, {
    method: "POST",
    headers: { Authorization: `Bearer ${oidc.value}`, "Content-Type": "application/json" },
    body: "{}"
  });
  if (res.status === 401) fail("SecureFlow rejected the OIDC token (401). Is this repository linked to a SecureFlow project?");
  if (!res.ok) fail(`ingest-token exchange failed: ${res.status} ${await res.text()}`);
  const body = await res.json();
  if (!body.access_token) fail("ingest-token exchange returned no access_token.");
  return { token: body.access_token, batchSize: body.batch_size };
}
async function postBatch(url, token, envelope, index) {
  const res = await fetchWithRetry(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(envelope)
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
async function main() {
  const startedAt = (/* @__PURE__ */ new Date()).toISOString();
  const supabaseUrl = getInput("supabase_url");
  if (!supabaseUrl) fail("input `supabase_url` is required.");
  const scannersInput = getInput("scanners", "gitleaks,semgrep");
  const selected = new Set(scannersInput.split(",").map((s) => s.trim()).filter(Boolean));
  const semgrepConfig = getInput("semgrep_config", "auto");
  const actionVersion = getInput("action_version", "0.1.0");
  const workspace = process.env.GITHUB_WORKSPACE ?? process.cwd();
  const tmp = (0, import_node_fs.mkdtempSync)((0, import_node_path.join)((0, import_node_os.tmpdir)(), "secureflow-"));
  const outcomes = [];
  if (selected.has("gitleaks")) outcomes.push(await runGitleaks(workspace, tmp));
  if (selected.has("semgrep")) outcomes.push(await runSemgrep(workspace, tmp, semgrepConfig));
  if (outcomes.length === 0) fail(`no recognised scanners selected: ${scannersInput}`);
  const findings = redactFindings(outcomes.flatMap((o) => o.findings));
  const scannerMeta = outcomes.map((o) => o.meta);
  for (const meta of scannerMeta) {
    log(`SecureFlow: ${meta.scanner_id} ${meta.status} tool=${meta.tool_version} findings=${meta.declared_finding_count}`);
  }
  if (scannerMeta.every((m) => m.status === "failed")) {
    process.stdout.write("::error::SecureFlow: all scanners failed; see logs above.\n");
    process.exit(2);
  }
  const { token, batchSize } = await exchangeOidcToken(supabaseUrl.replace(/\/$/, ""));
  const scan = buildScanMeta(process.env, actionVersion, startedAt, (/* @__PURE__ */ new Date()).toISOString());
  const batches = buildBatches(scan, scannerMeta, findings, batchSize);
  log(`SecureFlow: ingesting ${findings.length} findings in ${batches.length} batch(es).`);
  for (let i = 0; i < batches.length; i++) {
    await postBatch(`${supabaseUrl.replace(/\/$/, "")}/functions/v1/ingest-scan`, token, batches[i], i);
  }
  log("SecureFlow: scan ingestion complete.");
  const sarifFile = getInput("sarif_file");
  if (sarifFile) {
    (0, import_node_fs.writeFileSync)(sarifFile, JSON.stringify(findingsToSarif(findings, actionVersion), null, 2));
    log(`SecureFlow: SARIF written to ${sarifFile}.`);
  }
  let policy = null;
  const policyJson = getInput("policy_json");
  if (policyJson) {
    try {
      policy = parsePolicy(JSON.parse(policyJson));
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
  main().catch((err) => {
    fail(err instanceof Error ? err.message : String(err));
  });
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  buildScanMeta,
  main
});
