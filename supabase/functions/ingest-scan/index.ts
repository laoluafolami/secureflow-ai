/**
 * SecureFlow scan batch ingestion (architecture v3.2 §10.1).
 *
 * Pipeline order is contractual:
 *   1. transport auth — a scoped HS256 ingest JWT minted by ingest-token;
 *      the tenant (org/project/repository) comes from its claims only.
 *   2. limits — application/json (optionally gzip), 2 MB decompressed,
 *      30 s body budget.
 *   3. schema — the shared envelope (§4), field paths on 422, no retry.
 *   4. semantics — cross-field checks (counts, batch index, scanners).
 *   5. secret guard (§10.5) — redaction is re-applied server-side; the
 *      backend never trusts the client's redaction pass.
 *   6. app.ingest_scan_batch — one transaction per batch via the public
 *      wrapper (service role only).
 *
 * Responses: 202 accepted (new batch), 200 duplicate batch, 409 same
 * external_id/index with different content, 422 invalid envelope,
 * 401 bad transport token (generic body, no oracle detail).
 */
import { adminConfigFromEnv, jsonResponse } from "../_shared/adminRest.ts";
import { decodeJwtSegment, INGEST_AUDIENCE } from "../_shared/oidc.ts";
import { detectSecret, redactFinding } from "../_shared/redaction.ts";
import {
  type FindingRecord,
  isCommitSha,
  MAX_FINDINGS_PER_REQUEST,
  normalisePath,
  pathSafetyError,
  SCANNER_IDS,
  type ScannerId,
  SCHEMA_VERSION,
  SEVERITIES,
} from "../_shared/schema/envelope.ts";

const MAX_BODY_BYTES = 2 * 1024 * 1024;
const BODY_TIMEOUT_MS = 30_000;
const EVENTS = new Set([
  "push",
  "pull_request",
  "schedule",
  "workflow_dispatch",
]);
const SCANNER_STATUSES = new Set(["complete", "failed", "partial"]);

interface IngestClaims {
  org_id: string;
  project_id: string;
  repository_uuid: string;
}

function unauthorized(): Response {
  return jsonResponse({ error: "unauthorized" }, 401);
}

function invalid(field: string, message: string): Response {
  return jsonResponse({ error: "invalid_envelope", field, message }, 422);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isUuid(value: unknown): value is string {
  return typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      value,
    );
}

function base64UrlDecode(segment: string): Uint8Array {
  const padded = segment.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(padded + "=".repeat((4 - (padded.length % 4)) % 4));
  return Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
}

function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}

/** Verify the scoped HS256 ingest JWT (§9.3 success-path token). */
async function verifyIngestToken(
  token: string,
  secret: string,
): Promise<IngestClaims | null> {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [headerSeg = "", payloadSeg = "", signatureSeg = ""] = parts;

  let header: Record<string, unknown>;
  let payload: Record<string, unknown>;
  try {
    header = decodeJwtSegment(headerSeg);
    payload = decodeJwtSegment(payloadSeg);
  } catch {
    return null;
  }
  if (header.alg !== "HS256") return null;
  if (payload.aud !== INGEST_AUDIENCE) return null;

  const now = Math.floor(Date.now() / 1000);
  const exp = payload.exp;
  const nbf = payload.nbf;
  if (typeof exp !== "number" || exp <= now) return null;
  if (typeof nbf === "number" && nbf > now + 60) return null;

  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"],
  );
  let signature: Uint8Array;
  try {
    signature = base64UrlDecode(signatureSeg);
  } catch {
    return null;
  }
  const expected = new Uint8Array(
    await crypto.subtle.sign(
      "HMAC",
      key,
      new TextEncoder().encode(`${headerSeg}.${payloadSeg}`),
    ),
  );
  if (!timingSafeEqual(signature, expected)) return null;

  const { org_id, project_id, repository_uuid } = payload;
  if (!isUuid(org_id) || !isUuid(project_id) || !isUuid(repository_uuid)) {
    return null;
  }
  return { org_id, project_id, repository_uuid };
}

async function readJsonBody(req: Request): Promise<unknown> {
  const contentType = req.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("application/json")) {
    throw new Error("bad_content_type");
  }
  const read = (async () => {
    const buffer = await req.arrayBuffer();
    if (buffer.byteLength > MAX_BODY_BYTES * 4) {
      throw new Error("body_too_large");
    }
    const encoding = (req.headers.get("content-encoding") ?? "")
      .toLowerCase();
    let bytes = new Uint8Array(buffer);
    if (encoding === "gzip") {
      const stream = new Blob([buffer]).stream().pipeThrough(
        new DecompressionStream("gzip"),
      );
      const decompressed = await new Response(stream).arrayBuffer();
      if (decompressed.byteLength > MAX_BODY_BYTES) {
        throw new Error("body_too_large");
      }
      bytes = new Uint8Array(decompressed);
    } else if (bytes.byteLength > MAX_BODY_BYTES) {
      throw new Error("body_too_large");
    }
    return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
  })();
  const timeout = new Promise<never>((_, reject) =>
    setTimeout(() => reject(new Error("body_timeout")), BODY_TIMEOUT_MS)
  );
  return await Promise.race([read, timeout]);
}

interface ValidatedBatch {
  externalId: string;
  commitSha: string;
  ref: string;
  event: string;
  startedAt: string;
  completedAt: string;
  actionVersion: string;
  batchesExpected: number;
  batchIndex: number;
  findings: FindingRecord[];
  scanners: unknown[];
}

function validateFinding(
  raw: unknown,
  index: number,
  declaredScanners: Set<string>,
): FindingRecord | Response {
  const at = `findings[${index}]`;
  if (!isRecord(raw)) return invalid(at, "finding must be an object");
  const scannerId = raw.scanner_id;
  if (
    typeof scannerId !== "string" ||
    !(SCANNER_IDS as readonly string[]).includes(scannerId)
  ) {
    return invalid(`${at}.scanner_id`, "unknown scanner_id");
  }
  if (!declaredScanners.has(scannerId)) {
    return invalid(`${at}.scanner_id`, "scanner not declared in scanners[]");
  }
  if (typeof raw.category !== "string" || raw.category.length === 0) {
    return invalid(`${at}.category`, "category is required");
  }
  if (typeof raw.rule_id !== "string" || raw.rule_id.length === 0) {
    return invalid(`${at}.rule_id`, "rule_id is required");
  }
  if (
    typeof raw.severity !== "string" ||
    !(SEVERITIES as readonly string[]).includes(raw.severity)
  ) {
    return invalid(`${at}.severity`, "unknown severity");
  }
  if (typeof raw.path !== "string") {
    return invalid(`${at}.path`, "path is required");
  }
  const pathError = pathSafetyError(raw.path);
  if (pathError !== null) return invalid(`${at}.path`, pathError);
  const startLine = raw.start_line;
  if (
    startLine !== null && startLine !== undefined &&
    (typeof startLine !== "number" || !Number.isInteger(startLine) ||
      startLine < 0)
  ) {
    return invalid(
      `${at}.start_line`,
      "start_line must be a non-negative integer or null",
    );
  }
  const endLine = raw.end_line;
  if (
    endLine !== null && endLine !== undefined &&
    (typeof endLine !== "number" || !Number.isInteger(endLine) || endLine < 0)
  ) {
    return invalid(
      `${at}.end_line`,
      "end_line must be a non-negative integer or null",
    );
  }
  if (typeof raw.message !== "string") {
    return invalid(`${at}.message`, "message is required");
  }
  if (typeof raw.identity_key !== "string") {
    return invalid(`${at}.identity_key`, "identity_key is required");
  }

  const str = (v: unknown): string | null =>
    typeof v === "string" && v.length > 0 ? v : null;
  return {
    scanner_id: scannerId as ScannerId,
    category: raw.category,
    rule_id: raw.rule_id,
    severity: raw.severity as FindingRecord["severity"],
    raw_severity: str(raw.raw_severity),
    severity_reason: typeof raw.severity_reason === "string"
      ? raw.severity_reason
      : "",
    path: normalisePath(raw.path),
    start_line: typeof startLine === "number" ? startLine : null,
    end_line: typeof endLine === "number" ? endLine : null,
    message: raw.message,
    identity_key: raw.identity_key,
    fixable: raw.fixable === true,
    package_ecosystem: str(raw.package_ecosystem),
    package_name: str(raw.package_name),
    package_version: str(raw.package_version),
    references: Array.isArray(raw.references)
      ? raw.references.filter((r): r is string => typeof r === "string")
      : [],
  };
}

function validateEnvelope(body: unknown): ValidatedBatch | Response {
  if (!isRecord(body)) return invalid("$", "envelope must be an object");
  if (body.schema_version !== SCHEMA_VERSION) {
    return invalid("schema_version", `expected ${SCHEMA_VERSION}`);
  }
  if (!isRecord(body.scan)) return invalid("scan", "scan is required");
  if (!isRecord(body.batch)) return invalid("batch", "batch is required");
  if (!Array.isArray(body.findings)) {
    return invalid("findings", "findings must be an array");
  }
  if (!Array.isArray(body.scanners)) {
    return invalid("scanners", "scanners must be an array");
  }
  if (body.findings.length > MAX_FINDINGS_PER_REQUEST) {
    return invalid(
      "findings",
      `at most ${MAX_FINDINGS_PER_REQUEST} findings per request`,
    );
  }

  const scan = body.scan;
  const batch = body.batch;
  if (
    typeof scan.external_id !== "string" ||
    scan.external_id.length < 1 || scan.external_id.length > 128
  ) {
    return invalid("scan.external_id", "external_id must be 1-128 chars");
  }
  if (typeof scan.commit_sha !== "string" || !isCommitSha(scan.commit_sha)) {
    return invalid("scan.commit_sha", "commit_sha must be 40 lowercase hex");
  }
  if (
    typeof scan.ref !== "string" || scan.ref.length < 1 ||
    scan.ref.length > 512
  ) {
    return invalid("scan.ref", "ref must be 1-512 chars");
  }
  if (typeof scan.event !== "string" || !EVENTS.has(scan.event)) {
    return invalid("scan.event", "unknown event");
  }
  for (const field of ["started_at", "completed_at"] as const) {
    const v = scan[field];
    if (typeof v !== "string" || Number.isNaN(Date.parse(v))) {
      return invalid(`scan.${field}`, "must be an ISO timestamp");
    }
  }
  if (
    typeof scan.batches_expected !== "number" ||
    !Number.isInteger(scan.batches_expected) || scan.batches_expected < 1
  ) {
    return invalid("scan.batches_expected", "must be an integer >= 1");
  }
  if (
    typeof batch.index !== "number" || !Number.isInteger(batch.index) ||
    batch.index < 0
  ) {
    return invalid("batch.index", "must be a non-negative integer");
  }
  if (batch.index >= scan.batches_expected) {
    return invalid("batch.index", "index out of range for batches_expected");
  }
  if (batch.count !== scan.batches_expected) {
    return invalid("batch.count", "count must equal scan.batches_expected");
  }
  if (batch.finding_count !== body.findings.length) {
    return invalid(
      "batch.finding_count",
      "finding_count must equal findings length",
    );
  }

  const declared = new Set<string>();
  for (let i = 0; i < body.scanners.length; i++) {
    const s = body.scanners[i];
    if (!isRecord(s)) return invalid(`scanners[${i}]`, "must be an object");
    if (
      typeof s.scanner_id !== "string" ||
      !(SCANNER_IDS as readonly string[]).includes(s.scanner_id)
    ) {
      return invalid(`scanners[${i}].scanner_id`, "unknown scanner_id");
    }
    if (declared.has(s.scanner_id)) {
      return invalid(`scanners[${i}].scanner_id`, "duplicate scanner_id");
    }
    declared.add(s.scanner_id);
    if (typeof s.status !== "string" || !SCANNER_STATUSES.has(s.status)) {
      return invalid(`scanners[${i}].status`, "unknown scanner status");
    }
    if (
      typeof s.declared_finding_count !== "number" ||
      !Number.isInteger(s.declared_finding_count) ||
      s.declared_finding_count < 0
    ) {
      return invalid(
        `scanners[${i}].declared_finding_count`,
        "must be a non-negative integer",
      );
    }
  }

  const findings: FindingRecord[] = [];
  for (let i = 0; i < body.findings.length; i++) {
    const finding = validateFinding(body.findings[i], i, declared);
    if (finding instanceof Response) return finding;
    findings.push(finding);
  }

  return {
    externalId: scan.external_id,
    commitSha: scan.commit_sha,
    ref: scan.ref,
    event: scan.event,
    startedAt: scan.started_at as string,
    completedAt: scan.completed_at as string,
    actionVersion: typeof scan.action_version === "string"
      ? scan.action_version
      : "",
    batchesExpected: scan.batches_expected,
    batchIndex: batch.index,
    findings,
    scanners: body.scanners,
  };
}

/**
 * §10.5 server-side secret guard: never trust the client's redaction.
 * Applied to the allowlisted field set (message, package.name,
 * references[] — title is server-derived from rule_id). On a match the
 * whole batch is rejected 422 with the field path and rule name only;
 * the matched value is never echoed. Returns the rejection, or null.
 */
function secretGuardHit(
  findings: FindingRecord[],
): { field: string; rule: string } | null {
  for (let i = 0; i < findings.length; i++) {
    const finding = findings[i];
    if (!finding) continue;
    const checks: Array<[string, string]> = [
      [`findings[${i}].message`, finding.message],
      [`findings[${i}].package_name`, finding.package_name ?? ""],
      ...finding.references.map((r, j) =>
        [`findings[${i}].references[${j}]`, r] as [string, string]
      ),
    ];
    for (const [field, value] of checks) {
      const rule = detectSecret(value);
      if (rule !== null) return { field, rule };
    }
  }
  return null;
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") {
    return jsonResponse({ error: "method_not_allowed" }, 405);
  }

  // 1. Transport auth.
  const secret = Deno.env.get("INGEST_JWT_SECRET");
  const auth = req.headers.get("authorization") ?? "";
  const bearer = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (!secret || bearer.length === 0) return unauthorized();
  const claims = await verifyIngestToken(bearer, secret);
  if (claims === null) return unauthorized();

  // 2. Limits + parse.
  let body: unknown;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    const message = err instanceof Error ? err.message : "read_failed";
    if (message === "bad_content_type") {
      return invalid("content-type", "expected application/json");
    }
    if (message === "body_too_large") {
      return jsonResponse({ error: "body_too_large" }, 413);
    }
    if (message === "body_timeout") {
      return jsonResponse({ error: "body_timeout" }, 408);
    }
    return invalid("$", "body is not valid JSON");
  }

  // 3-4. Schema + semantics.
  const validated = validateEnvelope(body);
  if (validated instanceof Response) return validated;

  // 5. Secret guard (§10.5): reject the batch on a match, audit it.
  const config = adminConfigFromEnv();
  const hit = secretGuardHit(validated.findings);
  if (hit !== null) {
    await fetch(`${config.url}/rest/v1/audit_logs`, {
      method: "POST",
      headers: {
        apikey: config.serviceKey,
        Authorization: `Bearer ${config.serviceKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        org_id: claims.org_id,
        actor_type: "system",
        action: "ingest.secret_guard_rejected",
        target_type: "repository",
        target_id: claims.repository_uuid,
        metadata: {
          external_id: validated.externalId,
          field: hit.field,
          rule: hit.rule,
        },
      }),
    }).catch(() => null);
    return jsonResponse(
      { error: "secret_guard_rejected", field: hit.field, rule: hit.rule },
      422,
    );
  }
  // Belt and braces: still redact non-allowlisted fields before storage.
  const findings = validated.findings.map((f) => redactFinding(f));

  // 6. Ingest transaction (service role, wrapper RPC).
  const rpcBody = {
    p_batch: {
      org_id: claims.org_id,
      project_id: claims.project_id,
      repository_id: claims.repository_uuid,
      external_id: validated.externalId,
      commit_sha: validated.commitSha,
      ref: validated.ref,
      event: validated.event,
      is_pr: validated.event === "pull_request",
      started_at: validated.startedAt,
      completed_at: validated.completedAt,
      action_version: validated.actionVersion,
      batches_expected: validated.batchesExpected,
      batch_index: validated.batchIndex,
      findings,
      scanners: validated.scanners,
    },
  };

  let res: Response;
  try {
    res = await fetch(`${config.url}/rest/v1/rpc/ingest_scan_batch`, {
      method: "POST",
      headers: {
        apikey: config.serviceKey,
        Authorization: `Bearer ${config.serviceKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(rpcBody),
    });
  } catch {
    return jsonResponse({ error: "ingest_failed" }, 500);
  }

  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    if (
      detail.includes("secureflow_batch_conflict") ||
      detail.includes("secureflow_scan_conflict")
    ) {
      return jsonResponse({ error: "conflict" }, 409);
    }
    if (detail.includes("tenant mismatch")) {
      return jsonResponse({ error: "tenant_mismatch" }, 403);
    }
    return jsonResponse({ error: "ingest_failed" }, 500);
  }

  const payload = await res.json().catch(() => null) as unknown;
  const result = (Array.isArray(payload) ? payload[0] : payload) as
    | Record<string, unknown>
    | null;
  const scanId = result?.scan_id;
  if (typeof scanId !== "string") {
    return jsonResponse({ error: "ingest_failed" }, 500);
  }
  const duplicate = result?.duplicate_batch === true;
  return jsonResponse(
    { scan_id: scanId, status: result?.status ?? null, duplicate },
    duplicate ? 200 : 202,
  );
});
