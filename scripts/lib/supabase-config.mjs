/**
 * Approved Edge Function configuration (architecture §2.1).
 *
 * `false` means platform JWT verification is disabled and the function must
 * authenticate the caller itself as its first statement. `true` keeps the
 * platform verifier for genuine end-user sessions.
 */
export const EXPECTED_FUNCTIONS = Object.freeze({
  "ingest-token": false,
  "ingest-scan": false,
  "github-webhook": false,
  // GitHub App install start verifies the user JWT in-function (like
  // ai-assist); the callback hop has no user session, so the signed
  // single-use state is its credential.
  "github-install": false,
  "github-install-callback": false,
  "queue-worker": false,
  "admin-maintenance": false,
  "ai-assist": true,
  "org-membership": true,
});

/**
 * Validate a parsed supabase/config.toml document.
 *
 * Returns an array of human-readable error strings; an empty array means the
 * configuration matches the approved baseline.
 *
 * @param {Record<string, unknown>} config
 * @returns {string[]}
 */
export function validateSupabaseConfig(config) {
  const errors = [];
  const functions = config.functions;

  if (
    typeof functions !== "object" ||
    functions === null ||
    Array.isArray(functions)
  ) {
    return [
      "functions is missing; expected exactly nine [functions.<name>] tables",
    ];
  }

  const configured = Object.keys(functions);
  const expected = Object.keys(EXPECTED_FUNCTIONS);

  for (const name of expected) {
    if (!configured.includes(name)) {
      errors.push(`missing function entry: ${name}`);
    }
  }

  for (const name of configured) {
    if (!expected.includes(name)) {
      errors.push(`unexpected function entry: ${name}`);
    }
  }

  for (const [name, expectedValue] of Object.entries(EXPECTED_FUNCTIONS)) {
    const entry = functions[name];

    if (entry === undefined) {
      continue;
    }

    if (typeof entry !== "object" || entry === null) {
      errors.push(`${name}: expected a [functions.${name}] table`);
      continue;
    }

    const actual = entry.verify_jwt;

    if (typeof actual !== "boolean") {
      errors.push(
        `${name}: verify_jwt must be a boolean (found ${
          actual === undefined ? "missing" : typeof actual
        })`,
      );
      continue;
    }

    if (actual !== expectedValue) {
      errors.push(
        `${name}: verify_jwt must be ${expectedValue} (found ${actual})`,
      );
    }
  }

  const schemas = config.api?.schemas;

  if (!Array.isArray(schemas)) {
    errors.push(
      "api.schemas must be an array; the app schema must not be exposed",
    );
  } else if (schemas.includes("app")) {
    errors.push("app schema must not be exposed in api.schemas");
  }

  return errors;
}
