import assert from "node:assert/strict";
import { test } from "node:test";

import { resolveSupabaseConfig } from "../frontend/src/lib/supabaseConfig.ts";

const VALID_URL = "http://127.0.0.1:54321";

// Synthetic values assembled at runtime so no credential-shaped literal is
// committed. None of these are real keys.
const PUBLISHABLE_KEY = ["sb", "publishable", "fixture-not-a-real-key"].join("_");
const SECRET_KEY = ["sb", "secret", "fixture-not-a-real-key"].join("_");

test("returns the trimmed URL and publishable key", () => {
  const config = resolveSupabaseConfig({
    VITE_SUPABASE_URL: ` ${VALID_URL} `,
    VITE_SUPABASE_PUBLISHABLE_KEY: ` ${PUBLISHABLE_KEY} `,
  });

  assert.deepEqual(config, {
    url: VALID_URL,
    publishableKey: PUBLISHABLE_KEY,
  });
});

test("a missing URL fails and names the variable", () => {
  assert.throws(
    () =>
      resolveSupabaseConfig({
        VITE_SUPABASE_PUBLISHABLE_KEY: PUBLISHABLE_KEY,
      }),
    /VITE_SUPABASE_URL is not set/,
  );
});

test("a missing publishable key fails and names the variable", () => {
  assert.throws(
    () =>
      resolveSupabaseConfig({
        VITE_SUPABASE_URL: VALID_URL,
      }),
    /VITE_SUPABASE_PUBLISHABLE_KEY is not set/,
  );
});

test("blank values fail rather than producing an empty client", () => {
  assert.throws(
    () =>
      resolveSupabaseConfig({
        VITE_SUPABASE_URL: "   ",
        VITE_SUPABASE_PUBLISHABLE_KEY: PUBLISHABLE_KEY,
      }),
    /VITE_SUPABASE_URL is not set/,
  );

  assert.throws(
    () =>
      resolveSupabaseConfig({
        VITE_SUPABASE_URL: VALID_URL,
        VITE_SUPABASE_PUBLISHABLE_KEY: "",
      }),
    /VITE_SUPABASE_PUBLISHABLE_KEY is not set/,
  );
});

test("a secret key is rejected without echoing its value", () => {
  let caught;

  try {
    resolveSupabaseConfig({
      VITE_SUPABASE_URL: VALID_URL,
      VITE_SUPABASE_PUBLISHABLE_KEY: SECRET_KEY,
    });
  } catch (error) {
    caught = error;
  }

  assert.ok(caught instanceof Error, "expected a thrown Error");
  assert.match(caught.message, /must be the publishable key/);
  assert.equal(
    caught.message.includes(SECRET_KEY),
    false,
    "the error message must not contain the rejected key",
  );
});
