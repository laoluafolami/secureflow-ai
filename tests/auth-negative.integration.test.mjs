// Authentication negative tests against the real local Supabase stack (plan T9).
//
// These are integration tests, not unit tests: nothing is mocked. They send real
// HTTP requests to PostgREST (`/rest/v1/profiles`) and assert that unauthenticated
// and invalid callers are rejected by the platform, not by application code.
//
// Requires a running local stack (`supabase start`) with the migrations applied.
// Run with `npm run test:auth`. Deliberately not part of `npm run check`, which
// must pass without Docker; T10 wires this file into the database CI job.
//
// Configuration comes from the environment when present, otherwise from
// `supabase status -o env`. No secret is ever printed or committed.
//
// Asserted by plan T9:
//   1. no token                        -> 401
//   2. forged signature                -> 401
//   3. expired token                   -> 401
//   4. valid publishable key, no user  -> no profile rows (never 200 with data)

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHmac, randomUUID } from "node:crypto";
import { before, test } from "node:test";

const PROFILES_PATH = "/rest/v1/profiles?select=id,display_name,avatar_url";
const TIMEOUT_MS = 10_000;

let config;

function readStatusEnv() {
  const output = execFileSync("supabase", ["status", "-o", "env"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  });

  const values = {};
  for (const line of output.split(/\r?\n/)) {
    const match = /^([A-Z0-9_]+)="(.*)"$/.exec(line.trim());
    if (match) {
      values[match[1]] = match[2];
    }
  }
  return values;
}

function resolveConfig() {
  let status = {};
  try {
    status = readStatusEnv();
  } catch {
    // Fall through: environment variables may still be enough.
  }

  const url = process.env.SUPABASE_URL ?? status.API_URL;
  const publishableKey = process.env.SUPABASE_PUBLISHABLE_KEY ?? status.PUBLISHABLE_KEY;
  const jwtSecret = process.env.SUPABASE_JWT_SECRET ?? status.JWT_SECRET;
  const anonKey = process.env.SUPABASE_ANON_KEY ?? status.ANON_KEY;

  const missing = Object.entries({ url, publishableKey, jwtSecret }).filter(
    ([, value]) => typeof value !== "string" || value.length === 0,
  );

  if (missing.length > 0) {
    throw new Error(
      `Cannot resolve ${missing.map(([name]) => name).join(", ")}. ` +
        "Start the local stack with `supabase start`, or set SUPABASE_URL, " +
        "SUPABASE_PUBLISHABLE_KEY and SUPABASE_JWT_SECRET.",
    );
  }

  return { url, publishableKey, jwtSecret, anonKey };
}

/** Minimal HS256 JWT builder: the stack's own secret, or a deliberately wrong one. */
function signJwt(payload, secret) {
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const header = encode({ alg: "HS256", typ: "JWT" });
  const body = encode(payload);
  const signature = createHmac("sha256", secret).update(`${header}.${body}`).digest("base64url");
  return `${header}.${body}.${signature}`;
}

function bearerPayload(overrides = {}) {
  const now = Math.floor(Date.now() / 1000);
  return {
    iss: "supabase-demo",
    aud: "authenticated",
    role: "authenticated",
    sub: randomUUID(),
    iat: now - 10,
    exp: now + 300,
    ...overrides,
  };
}

async function getProfiles(headers = {}) {
  const response = await fetch(`${config.url}${PROFILES_PATH}`, {
    headers,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });

  const text = await response.text();
  let json = null;
  if (text.length > 0) {
    try {
      json = JSON.parse(text);
    } catch {
      // A non-JSON body is a rejection too; keep `json` null so the
      // row assertions treat it as "no data".
    }
  }

  return { status: response.status, text, json };
}

/** No response may carry a profile row, whatever the status code. */
function assertNoProfileRows(result, label) {
  if (Array.isArray(result.json)) {
    assert.equal(
      result.json.length,
      0,
      `${label}: expected no rows, received ${result.json.length}`,
    );
  } else {
    assert.equal(
      result.json !== null && typeof result.json === "object" && "id" in result.json,
      false,
      `${label}: expected no profile row in the response body`,
    );
  }
}

/** A PostgREST rejection proves the endpoint exists and refused the caller. */
function assertPostgrestRejection(result, label) {
  assert.equal(result.status, 401, `${label}: expected 401, received ${result.status}`);
  assert.equal(
    result.json !== null && typeof result.json === "object" && "code" in result.json,
    true,
    `${label}: expected a PostgREST error body, received ${result.text.slice(0, 120)}`,
  );
  assertNoProfileRows(result, label);
}

before(async () => {
  config = resolveConfig();

  const probe = await fetch(`${config.url}/rest/v1/`, {
    headers: { apikey: config.publishableKey },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  }).catch(() => null);

  assert.ok(
    probe,
    `The local Supabase API is not reachable at ${config.url}. Run \`supabase start\` first.`,
  );
});

test("requests without a token are rejected with 401", async () => {
  const result = await getProfiles();

  assertPostgrestRejection(result, "no token");
});

test("a forged signature is rejected with 401 and no data", async () => {
  const forged = signJwt(bearerPayload(), `${config.jwtSecret}-forged-signature`);

  const result = await getProfiles({
    apikey: config.publishableKey,
    Authorization: `Bearer ${forged}`,
  });

  assertPostgrestRejection(result, "forged signature");
  // PostgREST rejects an HS256 token it cannot verify with PGRST301; the exact
  // wording varies by version ("signature", "None of the keys was able to
  // decode the JWT"). What matters is that it is a token failure, not the
  // no-privilege error a valid `anon` token would produce.
  assert.match(
    JSON.stringify(result.json),
    /JWSError|signature|decode|wrong key/i,
    "the rejection must be a signature failure, not a missing-privilege error",
  );
  assert.doesNotMatch(
    JSON.stringify(result.json),
    /42501|permission denied/i,
    "a forged token must never reach the privilege check",
  );
});

test("an expired token is rejected with 401 and no data", async () => {
  const now = Math.floor(Date.now() / 1000);
  const expired = signJwt(
    bearerPayload({ iat: now - 600, exp: now - 60 }),
    config.jwtSecret,
  );

  const result = await getProfiles({
    apikey: config.publishableKey,
    Authorization: `Bearer ${expired}`,
  });

  assertPostgrestRejection(result, "expired token");
  assert.match(
    JSON.stringify(result.json),
    /expired/i,
    "the rejection must name expiry, not a signature or privilege failure",
  );
});

test("the publishable key alone (no user) returns no profile rows", async () => {
  const result = await getProfiles({ apikey: config.publishableKey });

  // `anon` holds no privilege on public.profiles (T8), so the platform answers
  // 401/42501 instead of 200 with an empty array. Both outcomes are accepted;
  // returning rows is not.
  assert.ok(
    result.status !== 200 || Array.isArray(result.json),
    `publishable key only: expected a rejection or an empty array, received ${result.text.slice(0, 120)}`,
  );
  assertNoProfileRows(result, "publishable key only");

  if (result.status === 200) {
    assert.equal(result.json.length, 0, "the anon role must read zero profiles");
  } else {
    assert.ok(
      result.status === 401 || result.status === 403,
      `publishable key only: expected 401/403 or 200 [], received ${result.status}`,
    );
  }
});
