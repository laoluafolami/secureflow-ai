function assertEquals(actual: unknown, expected: unknown): void {
  const a = JSON.stringify(actual) ?? String(actual);
  const e = JSON.stringify(expected) ?? String(expected);
  if (a !== e) {
    throw new Error(`assertEquals failed: actual=${a} expected=${e}`);
  }
}
import { normaliseGitleaks } from "./gitleaks.ts";

Deno.test("normaliseGitleaks never copies the secret value into the record", () => {
  const raw = [{
    RuleID: "aws-access-key-id",
    Description: "AWS Access Key ID",
    StartLine: 3,
    EndLine: 3,
    File: "config/keys.txt",
    Fingerprint: "fp-1",
    Secret: "AKIAIOSFODNN7EXAMPLE",
    Match: "AKIAIOSFODNN7EXAMPLE",
  }];
  const out = normaliseGitleaks(raw);
  assertEquals(out.length, 1);
  assertEquals(JSON.stringify(out).includes("AKIAIOSFODNN7EXAMPLE"), false);
  assertEquals(out[0]?.severity, "critical");
  assertEquals(out[0]?.identity_key, "fp-1");
});

Deno.test("normaliseGitleaks maps api-key rules to high, unknown to medium, skips fileless", () => {
  const out = normaliseGitleaks([
    { RuleID: "generic-api-key", File: "a.ts" },
    { RuleID: "something-else", File: "b.ts" },
    { RuleID: "no-file-rule" },
  ]);
  assertEquals(out.length, 2);
  assertEquals(out[0]?.severity, "high");
  assertEquals(out[1]?.severity, "medium");
});
