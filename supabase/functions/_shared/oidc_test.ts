function assertEquals(actual: unknown, expected: unknown): void {
  const a = JSON.stringify(actual) ?? String(actual);
  const e = JSON.stringify(expected) ?? String(expected);
  if (a !== e) {
    throw new Error(`assertEquals failed: actual=${a} expected=${e}`);
  }
}
import {
  type GitHubClaims,
  INGEST_AUDIENCE,
  mintIngestJwt,
  validateGitHubClaims,
  verifyRs256Jwt,
} from "./oidc.ts";

const NOW = 1_700_000_000;

function validClaims(overrides: Partial<GitHubClaims> = {}): GitHubClaims {
  return {
    iss: "https://token.actions.githubusercontent.com",
    aud: INGEST_AUDIENCE,
    exp: NOW + 300,
    iat: NOW,
    nbf: NOW - 10,
    jti: "unique-jti-1",
    repository_id: 12345,
    repository_owner_id: 678,
    repository: "acme/widgets",
    ref: "refs/heads/main",
    ref_type: "branch",
    event_name: "push",
    workflow_ref: "acme/widgets/.github/workflows/scan.yml@refs/heads/main",
    run_id: 999,
    run_attempt: 1,
    ...overrides,
  };
}

Deno.test("validateGitHubClaims accepts a well-formed token", () => {
  const result = validateGitHubClaims(validClaims(), NOW);
  assertEquals(result?.repository_id, 12345);
  assertEquals(result?.replay_key, "unique-jti-1");
  assertEquals(result?.is_pr, false);
});

Deno.test("validateGitHubClaims rejects wrong issuer and audience", () => {
  assertEquals(
    validateGitHubClaims(validClaims({ iss: "https://example.com" }), NOW),
    null,
  );
  assertEquals(
    validateGitHubClaims(validClaims({ aud: "someone-else" }), NOW),
    null,
  );
});

Deno.test("validateGitHubClaims rejects expired, stale-iat and future-nbf tokens", () => {
  assertEquals(
    validateGitHubClaims(validClaims({ exp: NOW - 3600 }), NOW),
    null,
  );
  assertEquals(
    validateGitHubClaims(validClaims({ iat: NOW - 12 * 60 }), NOW),
    null,
  );
  assertEquals(
    validateGitHubClaims(validClaims({ nbf: NOW + 3600 }), NOW),
    null,
  );
});

Deno.test("validateGitHubClaims rejects foreign workflow, bad event and bad ref_type", () => {
  assertEquals(
    validateGitHubClaims(
      validClaims({ workflow_ref: "evil/repo/.github/workflows/x.yml@main" }),
      NOW,
    ),
    null,
  );
  assertEquals(
    validateGitHubClaims(
      validClaims({ event_name: "pull_request_target" }),
      NOW,
    ),
    null,
  );
  assertEquals(
    validateGitHubClaims(validClaims({ ref_type: "pull" }), NOW),
    null,
  );
});

Deno.test("validateGitHubClaims falls back to run_id replay key and flags PRs", () => {
  const result = validateGitHubClaims(
    validClaims({ jti: undefined, event_name: "pull_request" }),
    NOW,
  );
  assertEquals(result?.replay_key, "999:1");
  assertEquals(result?.is_pr, true);
});

function b64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function makeKeyPair() {
  return await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  );
}

Deno.test("verifyRs256Jwt verifies a genuine token and rejects tampering", async () => {
  const keyPair = await makeKeyPair();
  const jwk = await crypto.subtle.exportKey("jwk", keyPair.publicKey);
  const seg = (v: unknown) =>
    b64url(new TextEncoder().encode(JSON.stringify(v)));
  const header = seg({ alg: "RS256", kid: "k1" });
  const payload = seg({ sub: "x" });
  const input = `${header}.${payload}`;
  const sig = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    keyPair.privateKey,
    new TextEncoder().encode(input),
  );
  const token = `${input}.${b64url(new Uint8Array(sig))}`;
  assertEquals((await verifyRs256Jwt(token, jwk as never))?.sub, "x");
  const tampered = `${header}.${seg({ sub: "y" })}.${
    b64url(new Uint8Array(sig))
  }`;
  assertEquals(await verifyRs256Jwt(tampered, jwk as never), null);
});

Deno.test("verifyRs256Jwt rejects alg=none and HS256 confusion", async () => {
  const keyPair = await makeKeyPair();
  const jwk = await crypto.subtle.exportKey("jwk", keyPair.publicKey);
  const seg = (v: unknown) =>
    b64url(new TextEncoder().encode(JSON.stringify(v)));
  const payload = seg({ sub: "x" });
  assertEquals(
    await verifyRs256Jwt(
      `${seg({ alg: "none", kid: "k1" })}.${payload}.`,
      jwk as never,
    ),
    null,
  );
  assertEquals(
    await verifyRs256Jwt(
      `${seg({ alg: "HS256", kid: "k1" })}.${payload}.abc`,
      jwk as never,
    ),
    null,
  );
});

Deno.test("mintIngestJwt produces HS256 token with 15-minute expiry", async () => {
  const token = await mintIngestJwt(
    { sub: "github:1" },
    "test-secret-for-unit-tests-only-long",
    NOW,
  );
  const parts = token.split(".");
  assertEquals(parts.length, 3);
  const payloadSeg = parts[1] ?? "";
  const payload = JSON.parse(
    new TextDecoder().decode(
      Uint8Array.from(
        atob(payloadSeg.replace(/-/g, "+").replace(/_/g, "/") + "=="),
        (c) => c.charCodeAt(0),
      ),
    ),
  );
  assertEquals(payload.exp - payload.iat, 15 * 60);
});
