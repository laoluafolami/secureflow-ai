/**
 * Shared guard for Edge Functions with platform JWT verification disabled
 * (AGENTS.md §9): queue-worker and admin-maintenance must reject
 * unauthenticated calls themselves, as their first statement. Authentication
 * is a constant-time comparison against a dedicated shared secret env var;
 * there is no user identity in these calls, so a user JWT is never accepted.
 */

export function constantTimeEqual(a: string, b: string): boolean {
  const encoder = new TextEncoder();
  const bytesA = encoder.encode(a);
  const bytesB = encoder.encode(b);
  if (bytesA.byteLength !== bytesB.byteLength) return false;
  let diff = 0;
  for (let i = 0; i < bytesA.byteLength; i++) {
    diff |= (bytesA[i] ?? 0) ^ (bytesB[i] ?? 0);
  }
  return diff === 0;
}

/** Returns true when the request carries the expected bearer secret. */
export function hasValidSharedSecret(
  req: Request,
  env: { get(name: string): string | undefined },
  envName: string,
): boolean {
  const expected = env.get(envName)?.trim() ?? "";
  if (expected.length === 0) return false;
  const authorization = req.headers.get("authorization") ?? "";
  const presented = authorization.startsWith("Bearer ")
    ? authorization.slice(7)
    : "";
  return presented.length > 0 && constantTimeEqual(presented, expected);
}
