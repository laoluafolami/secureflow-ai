import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import {
  APPROVED_VITE_VARS,
  checkBuildDirectory,
  checkBuildText,
} from "../scripts/lib/build-secret-checks.mjs";

const temporaryRoots = [];

async function makeBuild(files) {
  const root = await mkdtemp(join(tmpdir(), "build-secrets-"));
  temporaryRoots.push(root);

  for (const [path, content] of Object.entries(files)) {
    const fullPath = join(root, path);
    await mkdir(join(fullPath, ".."), { recursive: true });
    await writeFile(fullPath, content);
  }

  return root;
}

after(async () => {
  for (const root of temporaryRoots) {
    await rm(root, { recursive: true, force: true });
  }
});

test("the approved variable list is exactly the two public names", () => {
  assert.deepEqual([...APPROVED_VITE_VARS], [
    "VITE_SUPABASE_URL",
    "VITE_SUPABASE_PUBLISHABLE_KEY",
  ]);
});

test("a bundle holding only the publishable values is accepted", () => {
  const text = [
    'const u="http://127.0.0.1:54321";',
    'const k="sb_publishable_local";',
    'console.log(u,k);',
  ].join("\n");

  assert.deepEqual(checkBuildText(text), []);
});

test("the library's bare key-format prefix is allowed", () => {
  // @supabase/supabase-js ships this literal to detect the key format.
  const text = "e=>e.startsWith(`sb_publishable_`)||e.startsWith(`sb_" + "secret_`)";

  assert.deepEqual(checkBuildText(text), []);
});

test("an inlined secret key value is rejected", () => {
  const errors = checkBuildText(
    "const k='sb_" + "secret_" + "0123456789abcdefghijklmnop';\n",
  );

  assert.deepEqual(errors, ["build output contains a secret key value"]);
});

test("a service-role reference in the bundle is rejected", () => {
  const errors = checkBuildText('const role="service_' + 'role";');

  assert.deepEqual(errors, [
    'build output contains the forbidden marker "service_role"',
  ]);
});

test("an unapproved VITE_ variable is rejected", () => {
  const errors = checkBuildText("import.meta.env.VITE_SUPABASE_SERVICE_ROLE_KEY");

  assert.equal(errors.length, 2);
  assert.ok(
    errors.includes(
      "build output references unapproved environment variable VITE_SUPABASE_SERVICE_ROLE_KEY",
    ),
  );
  assert.ok(errors.includes('build output contains the forbidden marker "service_role"'));
});

test("the approved VITE_ names are not flagged", () => {
  const text = `${APPROVED_VITE_VARS.join(" ")} VITE_SUPABASE_URL_X`;

  assert.deepEqual(checkBuildText(text), [
    "build output references unapproved environment variable VITE_SUPABASE_URL_X",
  ]);
});

test("a clean directory passes, including nested assets", async () => {
  const root = await makeBuild({
    "index.html": '<div id="root"></div>',
    "assets/app.js": "const key='sb_publishable_local';",
    "assets/logo.png": "sb_" + "secret_" + "0123456789abcdefghijklmnop",
  });

  assert.deepEqual(await checkBuildDirectory(root), []);
});

test("a nested artifact leaks the cause with a relative path", async () => {
  const root = await makeBuild({
    "index.html": "<div></div>",
    "assets/app.js": "service_" + "role",
  });

  assert.deepEqual(await checkBuildDirectory(root), [
    'assets/app.js contains the forbidden marker "service_role"',
  ]);
});

test("a missing directory fails instead of passing silently", async () => {
  const root = await makeBuild({});

  assert.deepEqual(await checkBuildDirectory(join(root, "dist")), [
    `${join(root, "dist")} does not exist; run the frontend build first`,
  ]);
});

test("an empty directory fails instead of passing silently", async () => {
  const root = await makeBuild({ "assets/logo.png": "binary-placeholder" });

  assert.deepEqual(await checkBuildDirectory(root), [
    `${root} contains no text artifacts to scan`,
  ]);
});
