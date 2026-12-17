# ADR 0001 — Phase 0 workspace foundation

- **Status:** Accepted
- **Date:** 2026-12-09
- **Phase:** 0.1 (foundations)
- **Architecture:** `docs/archive/architecture-review-v3.2.md` §7.1, §7.2, §5.1, §15, §18

## Context

Phase 0 of the approved architecture establishes the repository layout, the
toolchain and the static checks before any product code. It must also prove that
shared code is portable: the same TypeScript is bundled for Node by the GitHub
Action and executed by Deno in Supabase Edge Functions.

## Decision

1. **Monorepo layout** exactly as §7.1: `frontend/`, `supabase/`, `action/`,
   `conformance/`, `docs/`. Shared code lives at
   `supabase/functions/_shared/` — the path the Supabase CLI bundles by design —
   and never at a repo-root `shared/` (§7.2).
2. **Two package manifests.** `frontend/package.json` owns the Vite app so the
   Netlify build (`base = "frontend"`) is self-contained; the root
   `package.json` owns workspace tooling (ESLint, TypeScript, Deno). `npm
   workspaces` is not used, because Netlify's per-directory base expects its own
   install and lockfile.
3. **Strict, environment-neutral TypeScript.** `tsconfig.base.json` sets
   `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes` and
   `verbatimModuleSyntax`. The root `tsconfig.json` covers only `_shared` and
   loads no DOM or Node libs (`types: []`), so a stray `node:` or platform
   global fails the Node-side type check. `deno check` is the second,
   independent proof of portability (§15).
4. **Deno is pinned project-locally** as a dev dependency so the local check is
   reproducible; CI uses the official `setup-deno` action instead.
5. **Netlify** configuration follows §5.1 verbatim: Node 22, SPA fallback,
   security headers, CSP, immutable asset caching. No Netlify Functions.
6. **Local Supabase origin only.** Until a hosted project exists, the CSP allows
   `http://127.0.0.1:54321` and `ws://127.0.0.1:54321`. A placeholder
   `PROJECT_REF` or a wildcard would either be invented configuration or weaken
   the CSP, so neither is used.

## Consequences

- CI pins Node 22 while the dev machine may run a newer Node; CI is
  authoritative for the deployment target.
- Provisioning the hosted Supabase project requires a two-origin CSP change in
  `netlify.toml` and Netlify environment variables. This is documented inline
  in `netlify.toml`, not automated.
- The seven-function `supabase/config.toml`, `public.health()` and the
  self-scan belong to Phase 0.2–0.4 and are deliberately absent here; no
  function stubs exist, so no unauthenticated endpoint can be deployed.
