# Phase 0.4 Report — Gitleaks Secrets Scanning

**Status:** complete, awaiting approval. **Date:** 2026-12-09.
**Baseline:** Revision 3.2 §18 Phase 0 acceptance (“self-scan fails on a planted secret”).

## 1. Files created or modified

- `.github/workflows/ci.yml` — two new jobs: `secrets-scan`, `secrets-self-test`; one new static-check step
- `scripts/lib/secrets-scan-checks.mjs` — new workflow guards
- `tests/secrets-scan.test.mjs` — new tests (9)
- `package.json` — added `test:secrets`, included in `check`
- `docs/reports/phase-0.4-report.md` — this report

No new dependency, secret, paid service or Gitleaks config file was added.

## 2. What was implemented

- `secrets-scan` runs the official action pinned to
  `gitleaks/gitleaks-action@e0c47f4f8be36e29cdc102c57e68cb5cbf0e8d1e` (verified as the
  v3/Node 24 commit) with full-history checkout. Findings fail the job by the action’s
  default non-zero exit.
- Secret exposure is minimised: PR comments, job summaries and SARIF artifact upload are
  disabled; the scan runs on the runner only (`GITHUB_TOKEN` from secrets).
- `secrets-self-test` downloads a pinned Gitleaks 8.30.1 release, verifies its SHA-256
  checksum, then proves the scanner: (a) passes a benign directory, (b) detects a planted
  synthetic secret and exits non-zero, (c) prints no secret value under `--redact`. The
  fixture is removed in an `if: always()` step. The synthetic value is assembled from two
  parts at runtime, so the full string exists nowhere in the repository or history.
- `scripts/lib/secrets-scan-checks.mjs` guards the workflow statically: pinned SHA only,
  full-history checkout, redaction, disabled summary/artifact/comments, checksum
  verification, detection assertion, cleanup, and absence of the joined synthetic value.

## 3. Tests and checks

| Check | Result |
|---|---|
| Local Gitleaks 8.30.1 (Windows) on synthetic fixture | **executed** — detected, exit 1, output `REDACTED` |
| Same scanner on benign directory | **executed** — exit 0, no leaks |
| Same scanner on filtered copy of this project | **executed** — 441 KB scanned, no leaks, exit 0 |
| Extracted self-test shell logic run locally | **executed** — passed all three assertions |
| `npm run test:secrets` | 9/9 pass (1 real-file, 8 mutation negatives) |
| `npm run check` | exit 0 — lint, typechecks, 8+14+9 tests, Deno |
| `ci.yml` YAML parse / job structure | pass (4 jobs, expected step counts) |
| `bash -n` on new workflow run blocks | pass |

The GitHub-hosted action itself was **not executed**: there is no remote or GitHub CI run.
Static workflow validation and local scanner execution are reported separately for that
reason.

## 4. Outstanding limitations

- The official action’s behaviour is unverified on GitHub. `GITLEAKS_LICENSE` is required
  for organisation-owned repositories (free key from gitleaks.io); without it the job
  fails before scanning. Personal repositories need no licence.
- The action’s bundled Gitleaks version is not pinned by this repository (the self-test
  pins its own CLI to 8.30.1).
- Local scanning used `gitleaks dir` because the repository has **no commits**; CI scans
  full Git history, which local verification cannot reproduce.
- The new jobs use `actions/checkout@v6` (as the action’s v3 docs require for Node 24);
  the existing `static` job still uses `@v4`. That pre-existing inconsistency was left
  untouched as out of scope.
- No schedule trigger was added; scheduling belongs to later operational phases.

## 5. Restrictions respected

No Phase 0.5, no other scanners, no architecture changes (hashes unchanged,
`4717fc73…`), no real credentials or secrets, no raw-envelope storage or
`queue-backstop.yml`, no deployment or hosted connection, nothing staged/committed/reset,
parent repository not accessed.
