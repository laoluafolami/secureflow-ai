import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { parse } from "smol-toml";

import { validateSupabaseConfig } from "../scripts/lib/supabase-config.mjs";

function loadFixture(name) {
  const contents = readFileSync(
    new URL(`./fixtures/supabase/${name}`, import.meta.url),
    "utf8",
  );
  return parse(contents);
}

function loadProjectConfig() {
  const contents = readFileSync(
    new URL("../supabase/config.toml", import.meta.url),
    "utf8",
  );
  return parse(contents);
}

test("the real project configuration is valid", () => {
  assert.deepEqual(validateSupabaseConfig(loadProjectConfig()), []);
});

test("a correct fixture passes", () => {
  assert.deepEqual(validateSupabaseConfig(loadFixture("valid.toml")), []);
});

test("a missing function fails", () => {
  const errors = validateSupabaseConfig(loadFixture("missing-function.toml"));

  assert.deepEqual(errors, ["missing function entry: ai-assist"]);
});

test("an unexpected function fails", () => {
  const errors = validateSupabaseConfig(
    loadFixture("unexpected-function.toml"),
  );

  assert.deepEqual(errors, ["unexpected function entry: preview-worker"]);
});

test("a changed verify_jwt value fails in both directions", () => {
  const errors = validateSupabaseConfig(loadFixture("wrong-jwt.toml"));

  assert.deepEqual(errors, [
    "ingest-token: verify_jwt must be false (found true)",
    "ai-assist: verify_jwt must be true (found false)",
  ]);
});

test("a missing verify_jwt fails", () => {
  const errors = validateSupabaseConfig(loadFixture("missing-jwt.toml"));

  assert.deepEqual(errors, [
    "queue-worker: verify_jwt must be a boolean (found missing)",
  ]);
});

test("exposing the app schema fails", () => {
  const errors = validateSupabaseConfig(loadFixture("app-schema.toml"));

  assert.deepEqual(errors, [
    "app schema must not be exposed in api.schemas",
  ]);
});

test("a configuration without a functions table fails", () => {
  const errors = validateSupabaseConfig({ api: { schemas: ["public"] } });

  assert.equal(errors.length, 1);
  assert.match(errors[0], /functions is missing/);
});
