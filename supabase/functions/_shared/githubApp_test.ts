import {
  constantTimeEqual,
  mintAppJwt,
  newInstallState,
  sha256Hex,
  verifyGitHubSignature,
} from "./githubApp.ts";

function assert(cond: boolean, message: string): void {
  if (!cond) throw new Error(message);
}

Deno.test("constantTimeEqual compares content", () => {
  assert(constantTimeEqual("abc", "abc"), "equal strings");
  assert(!constantTimeEqual("abc", "abd"), "different strings");
  assert(!constantTimeEqual("abc", "abcd"), "different lengths");
});

Deno.test("sha256Hex matches the known empty-string digest", async () => {
  const digest = await sha256Hex("");
  assert(
    digest ===
      "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    "empty digest",
  );
});

Deno.test("verifyGitHubSignature accepts a valid HMAC and rejects tampering", async () => {
  const secret = "test-secret";
  const body = '{"action":"created"}';
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(body),
  );
  const sig = "sha256=" +
    [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, "0")).join(
      "",
    );
  assert(await verifyGitHubSignature(secret, body, sig), "valid signature");
  assert(
    !(await verifyGitHubSignature(secret, body + "x", sig)),
    "tampered body rejected",
  );
  assert(!(await verifyGitHubSignature(secret, body, null)), "missing header");
  assert(
    !(await verifyGitHubSignature(secret, body, "sha1=abc")),
    "wrong algorithm prefix",
  );
});

Deno.test("newInstallState is 43-char base64url and unique", () => {
  const a = newInstallState();
  const b = newInstallState();
  assert(a.length === 43 && /^[A-Za-z0-9_-]+$/.test(a), "shape");
  assert(a !== b, "unique");
});

Deno.test("mintAppJwt produces a verifiable RS256 JWT", async () => {
  const pair = await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  );
  const pkcs8 = await crypto.subtle.exportKey("pkcs8", pair.privateKey);
  const pemBody = btoa(String.fromCharCode(...new Uint8Array(pkcs8)));
  const pem =
    `-----BEGIN PRIVATE KEY-----\n${pemBody}\n-----END PRIVATE KEY-----`;
  const jwt = await mintAppJwt("12345", pem, 1_700_000_000);
  const [header = "", payload = "", signature = ""] = jwt.split(".");
  const headerJson = JSON.parse(
    new TextDecoder().decode(
      Uint8Array.from(
        atob(header.replace(/-/g, "+").replace(/_/g, "/")),
        (c) => c.charCodeAt(0),
      ),
    ),
  ) as { alg: string };
  assert(headerJson.alg === "RS256", "alg header");
  const payloadJson = JSON.parse(
    new TextDecoder().decode(
      Uint8Array.from(
        atob(payload.replace(/-/g, "+").replace(/_/g, "/")),
        (c) => c.charCodeAt(0),
      ),
    ),
  ) as { iss: string; exp: number };
  assert(payloadJson.iss === "12345", "issuer is app id");
  assert(payloadJson.exp === 1_700_000_540, "9-minute expiry");
  const verified = await crypto.subtle.verify(
    "RSASSA-PKCS1-v1_5",
    pair.publicKey,
    Uint8Array.from(
      atob(signature.replace(/-/g, "+").replace(/_/g, "/")),
      (c) => c.charCodeAt(0),
    ) as BufferSource,
    new TextEncoder().encode(`${header}.${payload}`),
  );
  assert(verified, "signature verifies");
});
