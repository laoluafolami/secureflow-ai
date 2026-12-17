# SecureFlow scan action

Runs Gitleaks and Semgrep on the checked-out repository, redacts secrets on
your runner (raw scanner output never leaves the runner), exchanges the
GitHub OIDC token for a short-lived SecureFlow ingest token, and uploads
normalised findings in batches of at most 250.

## Example workflow

```yaml
name: SecureFlow scan
on: [push, pull_request, schedule]
permissions:
  contents: read
  id-token: write        # required for the OIDC exchange
  security-events: write # only if you upload SARIF (Phase 7)
jobs:
  scan:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0   # Gitleaks scans git history
      - name: Install Gitleaks
        run: |
          GITLEAKS_VERSION=8.24.3
          curl -sSfL "https://github.com/gitleaks/gitleaks/releases/download/v${GITLEAKS_VERSION}/gitleaks_${GITLEAKS_VERSION}_linux_x64.tar.gz" \
            | tar -xz -C /tmp gitleaks
          sudo install -m 0755 /tmp/gitleaks /usr/local/bin/gitleaks
      - name: Install Semgrep
        run: pipx install semgrep==1.90.0
      - uses: laoluafolami/secureflow-ai/action@<sha>  # pin a commit SHA
        with:
          supabase_url: https://<project-ref>.supabase.co
```

## Inputs

| Input | Default | Meaning |
|---|---|---|
| `supabase_url` | — (required) | SecureFlow project URL |
| `scanners` | `gitleaks,semgrep` | Comma-separated scanner list |
| `semgrep_config` | `auto` | Value passed to `semgrep scan --config` |
| `action_version` | `0.1.0` | Version label recorded on every scan |

## Behaviour notes

- The job needs `id-token: write`; without it the action fails fast with an
  explanatory message. No long-lived SecureFlow credential is stored.
- One OIDC exchange per run: the replay guard allows each GitHub OIDC token
  (`jti`) exactly once, so the action exchanges once and reuses the scoped
  15-minute ingest JWT for all batches.
- Retry policy follows architecture §3.3: `429/504/546/5xx` retry with
  backoff; `422` (validation/secret guard) and `409` (external_id conflict)
  fail the job immediately.
- If every selected scanner fails to run, the action fails rather than
  uploading an empty "clean" scan.
- `dist/index.js` is a committed esbuild bundle. After changing
  `src/index.ts` or anything under `supabase/functions/_shared/`, rebuild with
  `npm --prefix action install && npm --prefix action run build` and commit
  the bundle.
