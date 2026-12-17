import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  checkHealthMigration,
  checkHealthWorkflow,
} from "../scripts/lib/health-check-checks.mjs";

const migrationPath = new URL(
  "../supabase/migrations/20261209000000_create_public_health.sql",
  import.meta.url,
);
const workflowPath = new URL(
  "../.github/workflows/db-health.yml",
  import.meta.url,
);

const realMigration = readFileSync(migrationPath, "utf8");
const realWorkflow = readFileSync(workflowPath, "utf8");

function mutate(text, from, to) {
  assert.ok(text.includes(from), `mutation anchor not found: ${from}`);
  return text.replace(from, to);
}

test("the real health migration satisfies the guards", () => {
  assert.deepEqual(checkHealthMigration(realMigration), []);
});

test("the real health workflow satisfies the guards", () => {
  assert.deepEqual(checkHealthWorkflow(realWorkflow), []);
});

test("SECURITY DEFINER is rejected", () => {
  const errors = checkHealthMigration(
    mutate(realMigration, "security invoker", "security definer"),
  );

  assert.ok(errors.includes("must not be SECURITY DEFINER"));
});

test("a removed revoke is rejected", () => {
  const errors = checkHealthMigration(
    mutate(
      realMigration,
      "revoke all on function public.health() from public;",
      "",
    ),
  );

  assert.ok(errors.includes("must revoke all from public"));
});

test("table access is rejected", () => {
  const errors = checkHealthMigration(
    `${realMigration}\nselect count(*) from public.profiles;\n`,
  );

  assert.ok(errors.includes("must not read application tables"));
});

test("a changed health payload is rejected", () => {
  const errors = checkHealthMigration(
    mutate(realMigration, "'ok', true", "'ok', false"),
  );

  assert.ok(errors.includes("must return ok = true"));
});

test("a Bearer token instead of apikey is rejected", () => {
  const errors = checkHealthWorkflow(
    mutate(
      realWorkflow,
      '-H "apikey: ${SUPABASE_PUBLISHABLE_KEY}"',
      '-H "Authorization: Bearer ${SUPABASE_PUBLISHABLE_KEY}"',
    ),
  );

  assert.ok(errors.includes("must not send an Authorization header"));
  assert.ok(
    errors.includes("publishable key must be sent in the apikey header"),
  );
});

test("a missing workflow_dispatch trigger is rejected", () => {
  const errors = checkHealthWorkflow(
    mutate(realWorkflow, "workflow_dispatch:", "push_trigger:"),
  );

  assert.ok(errors.includes("workflow_dispatch trigger missing"));
});

test("a fixed backoff is rejected", () => {
  const errors = checkHealthWorkflow(
    mutate(realWorkflow, "sleep $(( attempt * 20 ))", "sleep 20"),
  );

  assert.ok(errors.includes("20s/40s backoff missing"));
});

test("a removed non-zero exit is rejected", () => {
  const errors = checkHealthWorkflow(realWorkflow.replaceAll("exit 1", "exit 0"));

  assert.ok(errors.includes("non-zero exit on failure missing"));
});

test("a removed prefix check is rejected", () => {
  const errors = checkHealthWorkflow(
    mutate(
      realWorkflow,
      "sb_publishable_*) : ;;",
      "*) : ;;",
    ),
  );

  assert.ok(errors.includes("publishable-key prefix check missing"));
});

test("the obsolete '|| echo 000' pattern is rejected", () => {
  const errors = checkHealthWorkflow(
    mutate(
      realWorkflow,
      '[ -z "${code:-}" ] && code="000"',
      '[ -z "${code:-}" ] && code="000" || echo "000"',
    ),
  );

  assert.ok(
    errors.includes('must not append "000" from curl exit handling'),
  );
});

test("collapsing transport and HTTP failures is rejected", () => {
  const errors = checkHealthWorkflow(
    mutate(realWorkflow, 'kind="transport"', 'kind="http"'),
  );

  assert.ok(
    errors.includes("transport failures must be classified separately"),
  );
});

test("the secret key is rejected", () => {
  const errors = checkHealthWorkflow(
    `${realWorkflow}\n# sb_secret_example\n`,
  );

  assert.ok(errors.includes("must not reference the secret key"));
});
