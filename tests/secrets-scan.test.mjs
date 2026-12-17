import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  GITLEAKS_ACTION_SHA,
  checkSecretsScanWorkflow,
} from "../scripts/lib/secrets-scan-checks.mjs";

const realWorkflow = readFileSync(
  new URL("../.github/workflows/ci.yml", import.meta.url),
  "utf8",
);

function mutate(text, from, to) {
  assert.ok(text.includes(from), `mutation anchor not found: ${from}`);
  return text.replace(from, to);
}

test("the real CI workflow satisfies the secrets-scan guards", () => {
  assert.deepEqual(checkSecretsScanWorkflow(realWorkflow), []);
});

test("an unpinned action tag is rejected", () => {
  const errors = checkSecretsScanWorkflow(
    mutate(
      realWorkflow,
      `gitleaks/gitleaks-action@${GITLEAKS_ACTION_SHA}`,
      "gitleaks/gitleaks-action@v3",
    ),
  );

  assert.ok(
    errors.includes("Gitleaks action must not be referenced by tag"),
  );
});

test("a shallow checkout is rejected", () => {
  const errors = checkSecretsScanWorkflow(
    mutate(realWorkflow, "fetch-depth: 0", "fetch-depth: 1"),
  );

  assert.ok(errors.includes("checkout must fetch full history"));
});

test("re-enabled summaries are rejected", () => {
  const errors = checkSecretsScanWorkflow(
    mutate(realWorkflow, 'GITLEAKS_ENABLE_SUMMARY: "false"', 'GITLEAKS_ENABLE_SUMMARY: "true"'),
  );

  assert.ok(errors.includes("job summaries must be disabled"));
});

test("re-enabled artifact upload is rejected", () => {
  const errors = checkSecretsScanWorkflow(
    mutate(
      realWorkflow,
      'GITLEAKS_ENABLE_UPLOAD_ARTIFACT: "false"',
      'GITLEAKS_ENABLE_UPLOAD_ARTIFACT: "true"',
    ),
  );

  assert.ok(errors.includes("SARIF artifact upload must be disabled"));
});

test("scanning without redaction is rejected", () => {
  const errors = checkSecretsScanWorkflow(
    realWorkflow.replaceAll(" --redact", ""),
  );

  assert.ok(errors.includes("self-test must scan with redaction enabled"));
});

test("committing the synthetic secret whole is rejected", () => {
  // Built at runtime so the full value never appears in the repository.
  const joined = ["sf_test_", "0123456789abcdef0123456789abcdef"].join("");
  const errors = checkSecretsScanWorkflow(
    realWorkflow.replace(
      '"sf_test_" "0123456789abcdef0123456789abcdef"',
      `"${joined}"`,
    ),
  );

  assert.ok(
    errors.includes("synthetic test secret must not be committed as one string"),
  );
});

test("skipping fixture cleanup is rejected", () => {
  const errors = checkSecretsScanWorkflow(
    mutate(realWorkflow, "if: always()", "if: success()"),
  );

  assert.ok(errors.includes("fixture cleanup must run even after failure"));
});

test("removing the detection assertion is rejected", () => {
  const errors = checkSecretsScanWorkflow(
    mutate(realWorkflow, "planted secret was not detected", "scan finished"),
  );

  assert.ok(
    errors.includes("self-test must fail when the planted secret is not detected"),
  );
});
