export const GITLEAKS_ACTION_SHA =
  "e0c47f4f8be36e29cdc102c57e68cb5cbf0e8d1e";

// The fixture value is assembled at runtime in CI; these two halves must never
// be stored concatenated in the repository.
const SYNTHETIC_KEY = ["sf_test_", "0123456789abcdef0123456789abcdef"].join("");

/**
 * Static invariants for the Gitleaks jobs in .github/workflows/ci.yml
 * (Phase 0.4).
 *
 * @param {string} yaml
 * @returns {string[]}
 */
export function checkSecretsScanWorkflow(yaml) {
  const errors = [];
  const text = yaml.replace(/\r\n/g, "\n");

  const required = [
    [
      new RegExp(`gitleaks/gitleaks-action@${GITLEAKS_ACTION_SHA}`),
      "Gitleaks action must be pinned to the approved commit SHA",
    ],
    [/fetch-depth:\s*0/, "checkout must fetch full history"],
    [
      /GITHUB_TOKEN:\s*\$\{\{\s*secrets\.GITHUB_TOKEN\s*\}\}/,
      "GITHUB_TOKEN must come from secrets",
    ],
    [
      /GITLEAKS_ENABLE_COMMENTS:\s*"false"/,
      "PR comments must be disabled",
    ],
    [/GITLEAKS_ENABLE_SUMMARY:\s*"false"/, "job summaries must be disabled"],
    [
      /GITLEAKS_ENABLE_UPLOAD_ARTIFACT:\s*"false"/,
      "SARIF artifact upload must be disabled",
    ],
    [
      /gitleaks_\$\{GITLEAKS_VERSION\}_linux_x64\.tar\.gz/,
      "self-test must download a pinned Gitleaks release",
    ],
    [/sha256sum -c -/, "self-test must verify the download checksum"],
    [/--redact/, "self-test must scan with redaction enabled"],
    [
      /sf_test_"\s+"0123456789abcdef/,
      "synthetic secret must be assembled at runtime, not committed whole",
    ],
    [
      /planted secret was not detected/,
      "self-test must fail when the planted secret is not detected",
    ],
    [
      /benign directory|scanner failed on a benign/,
      "self-test must check that a clean directory passes",
    ],
    [/if:\s*always\(\)/, "fixture cleanup must run even after failure"],
    [
      /rm -rf "\$RUNNER_TEMP\/gitleaks-planted"/,
      "self-test must remove its fixture",
    ],
  ];

  for (const [pattern, message] of required) {
    if (!pattern.test(text)) {
      errors.push(message);
    }
  }

  if (/gitleaks\/gitleaks-action@v?\d/.test(text)) {
    errors.push("Gitleaks action must not be referenced by tag");
  }

  if (text.includes(SYNTHETIC_KEY)) {
    errors.push("synthetic test secret must not be committed as one string");
  }

  if (/Authorization:/i.test(text)) {
    errors.push("must not send an Authorization header");
  }

  if (/sb_secret_/.test(text)) {
    errors.push("must not reference the secret key");
  }

  return errors;
}
