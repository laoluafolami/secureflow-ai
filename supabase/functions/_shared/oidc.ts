/**
 * GitHub Actions OIDC validation helpers (architecture v3.2 §9.3).
 *
 * Pure claim checks live here so every negative case is unit-testable
 * without a network. Signature verification uses WebCrypto RS256 against
 * the GitHub Actions JWKS; algorithm confusion (`none`, HS*) is rejected
 * before any key material is touched.
 */

export const GITHUB_OIDC_ISSUER = "https://token.actions.githubusercontent.com";
export const INGEST_AUDIENCE = "secureflow-ingest";
export const CLOCK_SKEW_SECONDS = 60;
export const MAX_TOKEN_AGE_SECONDS = 10 * 60;

export const ALLOWED_EVENTS = new Set([
  "push",
  "pull_request",
  "schedule",
  "workflow_dispatch",
]);

export interface GitHubClaims {
  iss?: unknown;
  aud?: unknown;
  exp?: unknown;
  nbf?: unknown;
  iat?: unknown;
  jti?: unknown;
  repository_id?: unknown;
  repository_owner_id?: unknown;
  repository?: unknown;
  ref?: unknown;
  ref_type?: unknown;
  event_name?: unknown;
  workflow_ref?: unknown;
  run_id?: unknown;
  run_attempt?: unknown;
  sub?: unknown;
  [key: string]: unknown;
}

export interface ValidatedClaims {
  repository_id: number;
  repository_owner_id: number;
  repository: string;
  ref: string;
  ref_type: string;
  event_name: string;
  workflow_ref: string;
  replay_key: string;
  expires_at: number;
  is_pr: boolean;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function toRepoId(value: unknown): number | null {
  if (isFiniteNumber(value)) return value;
  if (typeof value === "string" && /^[0-9]+$/.test(value)) {
    return Number(value);
  }
  return null;
}

/**
 * Validate claims per §9.3 checks 3–12 (signature is check 1, handled by
 * verifyRs256Jwt). Returns null on any failure; callers answer a generic
 * 401 so the failing check is never disclosed.
 */
export function validateGitHubClaims(
  claims: GitHubClaims,
  nowSeconds: number,
): ValidatedClaims | null {
  if (claims.iss !== GITHUB_OIDC_ISSUER) return null;

  const audOk = claims.aud === INGEST_AUDIENCE ||
    (Array.isArray(claims.aud) && claims.aud.includes(INGEST_AUDIENCE));
  if (!audOk) return null;

  if (!isFiniteNumber(claims.exp) || !isFiniteNumber(claims.iat)) return null;
  if (claims.exp <= nowSeconds - CLOCK_SKEW_SECONDS) return null;
  if (
    isFiniteNumber(claims.nbf) && claims.nbf > nowSeconds + CLOCK_SKEW_SECONDS
  ) {
    return null;
  }
  if (nowSeconds - claims.iat > MAX_TOKEN_AGE_SECONDS + CLOCK_SKEW_SECONDS) {
    return null;
  }
  if (claims.iat > nowSeconds + CLOCK_SKEW_SECONDS) return null;

  const repositoryId = toRepoId(claims.repository_id);
  const ownerId = toRepoId(claims.repository_owner_id);
  if (repositoryId === null || ownerId === null) return null;

  const repository = claims.repository;
  if (
    typeof repository !== "string" ||
    !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository)
  ) {
    return null;
  }

  const ref = claims.ref;
  const refType = claims.ref_type;
  if (typeof ref !== "string" || ref.length === 0) return null;
  if (refType !== "branch" && refType !== "tag") return null;

  const eventName = claims.event_name;
  if (typeof eventName !== "string" || !ALLOWED_EVENTS.has(eventName)) {
    return null;
  }

  // Workflow must live in the bound repository (§9.3 check 11).
  const workflowRef = claims.workflow_ref;
  if (
    typeof workflowRef !== "string" ||
    !workflowRef.startsWith(`${repository}/.github/workflows/`)
  ) {
    return null;
  }

  const replayKey = typeof claims.jti === "string" && claims.jti.length > 0
    ? claims.jti
    : isFiniteNumber(claims.run_id) || typeof claims.run_id === "string"
    ? `${String(claims.run_id)}:${String(claims.run_attempt ?? "1")}`
    : null;
  if (replayKey === null) return null;

  return {
    repository_id: repositoryId,
    repository_owner_id: ownerId,
    repository,
    ref,
    ref_type: refType,
    event_name: eventName,
    workflow_ref: workflowRef,
    replay_key: replayKey,
    expires_at: claims.exp,
    is_pr: eventName === "pull_request",
  };
}

function base64UrlDecode(segment: string): Uint8Array {
  const padded = segment.replace(/-/g, "+").replace(/_/g, "/") +
    "=".repeat((4 - (segment.length % 4)) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}

export function decodeJwtSegment(segment: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(
    new TextDecoder().decode(base64UrlDecode(segment)),
  );
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error("not a JSON object");
  }
  return parsed as Record<string, unknown>;
}

export interface Jwk {
  kty: string;
  kid?: string;
  n?: string;
  e?: string;
  [key: string]: unknown;
}

/**
 * Verify an RS256 JWT against a JWK. Rejects any other alg before touching
 * key material (§9.3 check 1: no `none`, no HS* confusion).
 */
export async function verifyRs256Jwt(
  token: string,
  jwk: Jwk,
): Promise<Record<string, unknown> | null> {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [headerSeg = "", payloadSeg = "", signatureSeg = ""] = parts;

  let header: Record<string, unknown>;
  let claims: Record<string, unknown>;
  try {
    header = decodeJwtSegment(headerSeg);
    claims = decodeJwtSegment(payloadSeg);
  } catch {
    return null;
  }
  if (header.alg !== "RS256") return null;
  if (typeof header.kid !== "string" || header.kid.length === 0) return null;

  let key: CryptoKey;
  try {
    key = await crypto.subtle.importKey(
      "jwk",
      jwk as JsonWebKey,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"],
    );
  } catch {
    return null;
  }

  let valid: boolean;
  try {
    valid = await crypto.subtle.verify(
      "RSASSA-PKCS1-v1_5",
      key,
      base64UrlDecode(signatureSeg) as BufferSource,
      new TextEncoder().encode(`${headerSeg}.${payloadSeg}`),
    );
  } catch {
    return null;
  }
  return valid ? claims : null;
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(
    /=+$/,
    "",
  );
}

/** Mint the scoped 15-minute HS256 ingest JWT (§9.3 success path). */
export async function mintIngestJwt(
  payload: Record<string, unknown>,
  secret: string,
  nowSeconds: number,
  ttlSeconds = 15 * 60,
): Promise<string> {
  const header = { alg: "HS256", typ: "JWT" };
  const fullPayload = {
    ...payload,
    iat: nowSeconds,
    exp: nowSeconds + ttlSeconds,
  };
  const encode = (value: unknown) =>
    base64UrlEncode(new TextEncoder().encode(JSON.stringify(value)));
  const signingInput = `${encode(header)}.${encode(fullPayload)}`;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(signingInput),
  );
  return `${signingInput}.${base64UrlEncode(new Uint8Array(signature))}`;
}
