function assertEquals(actual: unknown, expected: unknown): void {
  const a = JSON.stringify(actual) ?? String(actual);
  const e = JSON.stringify(expected) ?? String(expected);
  if (a !== e) {
    throw new Error(`assertEquals failed: actual=${a} expected=${e}`);
  }
}
import { redactFinding, redactFindings } from "./redaction.ts";
import type { FindingRecord } from "./schema/envelope.ts";

function finding(overrides: Partial<FindingRecord> = {}): FindingRecord {
  return {
    scanner_id: "semgrep",
    category: "sast",
    rule_id: "rule-1",
    severity: "high",
    raw_severity: "ERROR",
    severity_reason: "semgrep ERROR→high",
    path: "src/auth.ts",
    start_line: 10,
    end_line: 12,
    message: "Hardcoded password: hunter2hunter2hunter2hunter2 in config",
    identity_key: "abc123",
    fixable: false,
    package_ecosystem: null,
    package_name: null,
    package_version: null,
    references: ["https://example.com/password=hunter2hunter2"],
    ...overrides,
  };
}

Deno.test("redactFinding masks credential-like values in message and references", () => {
  const out = redactFinding(finding());
  assertEquals(out.message.includes("hunter2hunter2"), false);
  assertEquals(out.message.includes("[REDACTED]"), true);
  assertEquals(out.references[0]?.includes("hunter2hunter2"), false);
});

Deno.test("redactFinding leaves ordinary messages unchanged", () => {
  const out = redactFinding(
    finding({ message: "Possible SQL injection", references: [] }),
  );
  assertEquals(out.message, "Possible SQL injection");
});

Deno.test("redactFindings maps over batches and handles empty input", () => {
  assertEquals(redactFindings([]), []);
  assertEquals(redactFindings([finding()]).length, 1);
});
