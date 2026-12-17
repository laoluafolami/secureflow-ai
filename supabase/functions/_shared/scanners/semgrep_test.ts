function assertEquals(actual: unknown, expected: unknown): void {
  const a = JSON.stringify(actual) ?? String(actual);
  const e = JSON.stringify(expected) ?? String(expected);
  if (a !== e) {
    throw new Error(`assertEquals failed: actual=${a} expected=${e}`);
  }
}
import { normaliseSemgrep } from "./semgrep.ts";

Deno.test("normaliseSemgrep maps ERROR to high, never critical", () => {
  const out = normaliseSemgrep({
    results: [{
      check_id: "rule-x",
      path: "src/a.ts",
      start: { line: 1 },
      end: { line: 2 },
      extra: { message: "bad", severity: "ERROR", fingerprint: "f1" },
    }],
  });
  assertEquals(out[0]?.severity, "high");
  assertEquals(out[0]?.raw_severity, "ERROR");
});

Deno.test("normaliseSemgrep prefers metadata.severity including critical", () => {
  const out = normaliseSemgrep({
    results: [{
      check_id: "rule-y",
      path: "src/b.ts",
      start: { line: 5 },
      extra: {
        message: "very bad",
        severity: "ERROR",
        metadata: { severity: "CRITICAL", category: "security" },
      },
    }],
  });
  assertEquals(out[0]?.severity, "critical");
  assertEquals(out[0]?.category, "security");
});

Deno.test("normaliseSemgrep handles missing results and paths", () => {
  assertEquals(normaliseSemgrep({ results: [] }), []);
  assertEquals(normaliseSemgrep({}), []);
  assertEquals(normaliseSemgrep({ results: [{ check_id: "r" }] }), []);
});
