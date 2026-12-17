# SecureFlow AI — Phase 0 Alignment Verification and Requirements Report

> **Status:** read-only alignment review; no application code, package or migration created.
> **Baseline:** `docs/archive/architecture-review-v3.2.md` (Revision 3.2, 1,700 lines).
> **Date:** 2026-12-09.

---

## 1. Git root and safety preconditions

Verified before any other action: `git rev-parse --show-toplevel` returns
`C:/Users/laolu/Documents/2026Projects/secureflow-ai`. The parent `C:\Users\laolu` was never
treated as a repository, and all commands ran with this project as cwd. Nothing was staged or
committed; `git ls-files` is empty (the repository has no commits yet, branch `master`, no remote).

## 2. AGENTS.md sections changed: none were needed

AGENTS.md was inspected in full and each approved correction was checked at byte level before
editing. **Every one of the approved corrections (A–F, H, I) and the §10 Immediate Instruction
replacement is already present in the working tree.** AGENTS.md is 241 lines (the audit reviewed
220), consistent with the alignment having been applied previously. Rather than rewrite
already-correct text, **zero writes** were made to it. Formatting is intact: BOM `EF BB BF`, and
241 CR + 241 LF (uniform CRLF).

| Correction | Where it lives now | Verification |
|---|---|---|
| **A** — dispatch path | §3 L47; §7 L172 | "one entry point, `app.tick_queue()`, every 30 s"; "reconciles the previous dispatch and then calls … `app.dispatch_worker()`" |
| **B** — seven functions, `verify_jwt`, guard | §4 L96–97 | exactly-seven + CI count; five `verify_jwt=false`, two `true`; first-statement `_shared/auth.ts` guard |
| **C** — lease, gates, reconciliation, `halted`, reset, ack, limits | §7 L177–186 | 120 s lease refreshed at 45 s; four gates; 20 s grace; `halted` + `app.reset_dispatch()`; `202` + `waitUntil`; 10 messages / 75 s / 90 s / `read_ct` 5 archived |
| **D** — RLS mechanics | §4 L98–102 | `search_path = ''`, execute revoked from `public`/`anon`, `USING (true)` ban, `security_invoker = on`, CI assertions, pgTAP/redaction/CPU release blockers |
| **E** — ingest contract | §4 L104–106 | 250 findings per request total; `complete` requires all batches + reconciled counts; auto-close gated on `complete`; independent server-side guard → `422` + audit |
| **F** — local gate + AI context | §4 L107; §5 L123 | exit `0/1/2`; advisory never blocks; no source code or org/repo/author identifiers to the AI provider |
| **H** — sequencing | §6 L146 | Phase 0–10 in §18 is authoritative; Phase 0 lands first; Phase 10 follows Phase 5 |
| **I** — health specifics | §9 L226 | `public.health()` invoker + `revoke all from public` + `{ok, db_time, schema_version}`; `db-health.yml`; `SUPABASE_URL` / `SUPABASE_PUBLISHABLE_KEY`; CI-asserted `anon` rule |
| **§10 gate** | §10 L230–241 | Rev 3.2 approved; work proceeds from Phase 0; Phase 0 permitted without further architecture approval |

Exclusions honoured: no `queue-backstop.yml` text, no raw-envelope storage or retention language.
L236 ("Do not generate application code for unapproved phases") is **not** obsolete — it sits under
"For every phase beyond Phase 0", so it constrains later phases and does not block Phase 0.

## 3. Architecture documents untouched

Both files are byte-identical to each other and were only read:

```
4717fc7337b67d2873f55e584f8cc4fc3622449b4f32396cda36938686c8a6bd  docs/architecture-review.md
4717fc7337b67d2873f55e584f8cc4fc3622449b4f32396cda36938686c8a6bd  docs/archive/architecture-review-v3.2.md
```

Their being untracked means Git offers no baseline diff; the evidence is the recorded digest plus
the absence of any write from this session. Note that the two files are duplicates — that
duplication is a drift risk worth a decision (see §7).

## 4. Working tree

```
?? AGENTS.md
?? docs/
```

No staging, no commit, no package install, no application code. `AGENTS.md` 57d0758f…;
architecture files unchanged at 4717fc73….

## 5. Phase 0 — complete requirements (from §18 and the sections it depends on)

**Scope (§18 Phase 0, L1513):** `frontend/ supabase/ action/ conformance/ docs/`; `netlify.toml`;
CLI config with per-function `verify_jwt`; `_shared/` portability check; lint/typecheck/CI;
`.env.example`; ADRs; `public.health()` + `db-health.yml`.

Concretely:

1. **Workspace layout** — `frontend/`, `supabase/functions/_shared/`, `action/`, `conformance/`,
   `docs/` (§7.1 L383–402). Shared code must live at `supabase/functions/_shared/`, never a
   repo-root `shared/` (§7.2 L408).
2. **`netlify.toml`** (§5.1 L302–335) — `base = "frontend"`, `publish = "dist"`, Node 22, SPA 200
   fallback, security headers + CSP with `connect-src` pointing at the Supabase origin (substitute
   `PROJECT_REF`), immutable `/assets/*` caching. Netlify Functions absent.
3. **`supabase/config.toml`** — seven functions with `verify_jwt` `false` for `ingest-token`,
   `ingest-scan`, `github-webhook`, `queue-worker`, `admin-maintenance` and `true` for `ai-assist`,
   `org-membership` (§2.1 L133–142); `app` schema not exposed.
4. **`_shared/` portability** — portable TypeScript only (no `node:` imports, no `Deno.` globals in
   `policy/`, `schema/`), proven by compiling under both `tsc` and `deno check` (§7.2, §15 L1442);
   `cors.ts` origin allowlist, never `*`; `supabaseAdmin.ts` import allowlist enforced by CI grep.
5. **CI baseline** — `tsc --noEmit`, `eslint`, `deno check`, `deno lint`, `deno fmt --check` across
   frontend, action, functions, `_shared` (§15 L1441); function count asserted at 7; CI runs
   against `supabase start`, not a hosted project (§15 L1458).
6. **`.env.example`** — present, with no real values (§21/§5.2 var names).
7. **ADRs** — an ADR folder and initial records.
8. **`public.health()`** (§13.3 L1160–1178) — `language sql`, `stable`, `security invoker`,
   `set search_path = ''`, no table access, returns `{ok, db_time, schema_version}`,
   `revoke all … from public`, `grant execute … to anon, authenticated`.
9. **`.github/workflows/db-health.yml`** (§13.2–13.4) — publishable key in the `apikey` header only,
   `sb_publishable_` prefix guard, read-only query, 3 attempts with 20 s/40 s backoff, transport
   (`rc`) reported separately from HTTP (`code`), timestamp/project ref/result logged,
   `workflow_dispatch`, step summary, exit 1 on failure, secrets `SUPABASE_URL` /
   `SUPABASE_PUBLISHABLE_KEY`.
10. **Self-scan** — a check that fails the build on a planted secret.

**Acceptance (§18 L1514):** CI green; `_shared` compiles for Node **and** Deno; self-scan fails on a
planted secret; health workflow passes manually and fails on a bad URL; function count asserted at 7.

**Dependencies:** Phase 0 has no predecessor — it is the foundation. Phase 1 depends on Phase 0;
Phase 4 may run parallel to 1–3 but still after Phase 0; Phases 2–10 all assume Phase 0 outputs;
Phase 10 waits for Phase 5. (Rev 3.2 dropped the explicit `dep:` labels that Rev 2 carried, but §6
and §18's opening sentence fix the order.)

## 6. Recommended first implementation task

**Phase 0.1 — workspace skeleton + toolchain + CI static gate**, with no secrets and no feature code:

Create `frontend/`, `supabase/functions/_shared/`, `action/`, `conformance/`, `docs/adr/`, plus
`.gitignore`, `.env.example`, root and per-package `tsconfig`/`deno.json`, ESLint config, a minimal
portable module in `_shared/`, `netlify.toml`, and one CI workflow running format/lint/typecheck and
the dual Node/Deno check.

Acceptance: CI green on the scaffold; `_shared` typechecks under both `tsc` and `deno check`; no
secrets committed; `netlify.toml` builds the empty SPA. This is the smallest unit that is
independently verifiable and unblocks every later Phase 0 item. Defer `config.toml`'s seven
functions, the health RPC and the self-scan to Phase 0.2–0.4 until the ambiguities below are resolved.

## 7. Ambiguities requiring architectural approval

1. **Function count vs. no function bodies.** §18 accepts "function count asserted at 7" in Phase 0,
   yet functions are built in Phases 4/5/9/10. Either Phase 0 creates seven stubs — which, with
   `verify_jwt = false` and no guard yet, are deployable unauthenticated endpoints — or the CI
   assertion is introduced now but enforces only what exists. This needs a decision before
   `config.toml` is written.
2. **Phase 0 self-scan.** "Self-scan fails on a planted secret" presupposes a scanning workflow, but
   `action/` is Phase 4. Using raw Gitleaks pinned by SHA in a Phase 0 workflow is the obvious
   reading; alternatively the acceptance moves to Phase 4. Confirm which.
3. **`PROJECT_REF` and preview isolation.** `netlify.toml`'s CSP needs a Supabase origin. With no
   hosted project and no credentials, Phase 0 can only target the local stack (`127.0.0.1:54321`).
   Confirm local-only config with a documented substitution step, rather than inventing a project ref.
4. **Duplicate architecture files.** `docs/architecture-review.md` and
   `docs/archive/architecture-review-v3.2.md` are byte-identical. Keeping two copies is exactly how
   the AGENTS/architecture drift occurred. Decide whether the live copy becomes a pointer to the
   archived baseline.
5. **Health-check provisioning.** `db-health.yml` needs repository secrets and a Supabase URL, plus
   the open decision on `environment: db-health` reviewer gating (approval item 7). Phase 0 can build
   and locally test it, but cannot pass "workflow passes manually" until those exist.
6. **"CI green" precondition.** The repo has no commits and no remote, so Phase 0 acceptance can only
   be demonstrated locally until the project is committed and pushed — actions outside this task's
   authorization.

No implementation was started; work stops here for review.
