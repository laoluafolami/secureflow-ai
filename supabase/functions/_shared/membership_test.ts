import { validateInviteRequest } from "./membership.ts";

function assert(
  condition: unknown,
  message = "assertion failed",
): asserts condition {
  if (!condition) throw new Error(message);
}

function assertEquals(actual: unknown, expected: unknown): void {
  if (actual !== expected) {
    throw new Error(`expected ${String(expected)}, got ${String(actual)}`);
  }
}

const orgId = "10000000-0000-4000-8000-000000000001";

Deno.test("accepts a valid invite and normalises the email", () => {
  const result = validateInviteRequest({
    org_id: orgId,
    email: "  Ada@Example.Test ",
    role: "developer",
    redirect_to: "https://app.example.test/accept",
  });
  assert(result.ok);
  assertEquals(result.value.email, "ada@example.test");
  assertEquals(result.value.role, "developer");
  assertEquals(result.value.redirectTo, "https://app.example.test/accept");
});

Deno.test("rejects malformed invites", () => {
  const cases: unknown[] = [
    null,
    [],
    { org_id: "not-a-uuid", email: "ada@example.test", role: "developer" },
    { org_id: orgId, email: "not-an-email", role: "developer" },
    { org_id: orgId, email: "ada@example.test", role: "owner" },
    {
      org_id: orgId,
      email: "ada@example.test",
      role: "developer",
      redirect_to: "javascript:alert(1)",
    },
    {
      org_id: orgId,
      email: "ada@example.test",
      role: "developer",
      redirect_to: "not a url",
    },
  ];
  for (const body of cases) {
    assertEquals(validateInviteRequest(body).ok, false);
  }
});

Deno.test("rejects oversized input", () => {
  const result = validateInviteRequest({
    org_id: orgId,
    email: `${"a".repeat(300)}@example.test`,
    role: "viewer",
  });
  assert(!result.ok);
  assertEquals(result.error, "invalid_email");
});
