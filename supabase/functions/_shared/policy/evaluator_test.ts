/**
 * Conformance tests for the policy evaluator (Phase 7).
 *
 * Local assert helpers only — no remote imports, so `deno lint`/`deno fmt`
 * pass offline. Vectors live in conformance/policy-vectors.json so the
 * action (which bundles this same evaluator) is governed by the same set.
 */
import {
  countBySeverity,
  type EvaluableFinding,
  evaluatePolicy,
  parsePolicy,
  type SecurityPolicy,
} from "./evaluator.ts";
import { findingsToSarif } from "./sarif.ts";

let failures = 0;
function check(name: string, condition: boolean, detail = ""): void {
  if (condition) {
    console.log(`ok - ${name}`);
  } else {
    failures += 1;
    console.log(`not ok - ${name} ${detail}`);
  }
}

function equal(name: string, actual: unknown, expected: unknown): void {
  check(
    name,
    JSON.stringify(actual) === JSON.stringify(expected),
    `(got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)})`,
  );
}

interface Vector {
  name: string;
  findings: EvaluableFinding[];
  policy: SecurityPolicy | null;
  expect: { verdict: string; mode: string; exitCode: number };
}

const vectorsUrl = new URL(
  "../../../../conformance/policy-vectors.json",
  import.meta.url,
);
const parsed = JSON.parse(await Deno.readTextFile(vectorsUrl)) as {
  vectors: Vector[];
};

check("at least one vector", parsed.vectors.length > 0);
for (const vector of parsed.vectors) {
  const policy = vector.policy === null ? null : parsePolicy(vector.policy);
  const verdict = evaluatePolicy(vector.findings, policy);
  equal(`${vector.name}: verdict`, verdict.verdict, vector.expect.verdict);
  equal(`${vector.name}: mode`, verdict.mode, vector.expect.mode);
  equal(`${vector.name}: exitCode`, verdict.exitCode, vector.expect.exitCode);
}

const findings: EvaluableFinding[] = [
  {
    scanner_id: "gitleaks",
    category: "secret",
    rule_id: "r1",
    severity: "critical",
    path: "a.ts",
    message: "m",
  },
  {
    scanner_id: "semgrep",
    category: "sast",
    rule_id: "r2",
    severity: "high",
    path: "b.ts",
    message: "m",
  },
  {
    scanner_id: "semgrep",
    category: "sast",
    rule_id: "r3",
    severity: "weird",
    path: "c.ts",
    message: "m",
  },
];
equal("counts bucket unknown severities", countBySeverity(findings), {
  critical: 1,
  high: 1,
  medium: 0,
  low: 0,
  unknown: 1,
});

const sarif = findingsToSarif(findings, "9.9.9") as {
  version: string;
  runs: Array<
    {
      tool: { driver: { rules: unknown[] } };
      results: Array<{ level: string }>;
    }
  >;
};
equal("sarif version", sarif.version, "2.1.0");
equal("sarif dedupes rules", sarif.runs[0]!.tool.driver.rules.length, 3);
equal(
  "sarif critical is error level",
  sarif.runs[0]!.results[0]!.level,
  "error",
);
equal(
  "sarif unknown severity is note level",
  sarif.runs[0]!.results[2]!.level,
  "note",
);

let threw = false;
try {
  parsePolicy({ mode: "enforcing", rules: { max_high: -1 } });
} catch {
  threw = true;
}
check("parsePolicy rejects negative limits", threw);

if (failures > 0) {
  throw new Error(`${failures} policy evaluator check(s) failed`);
}
