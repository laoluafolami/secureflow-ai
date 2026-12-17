# ADR 0002 — Retain React 19

- **Status:** Accepted
- **Date:** 2026-12-09
- **Phase:** 0 (foundations)
- **Architecture:** `docs/archive/architecture-review-v3.2.md` §6, §18

## Context

Architecture §6 names **React 18** as the frontend library. The Phase 0.1 workspace
was created with React 19 (`react@19.3.1`, `react-dom@19.3.1`), which the final
Phase 0 audit flagged as an undocumented deviation.

React 19 is the current stable line and the frontend uses only APIs that are
present in both versions: `createRoot` from `react-dom/client`, `StrictMode`, and
function components. No React 18-only or concurrently removed API is used.

## Decision

Retain React 19. Do not downgrade to React 18.

Compatibility was verified against the installed toolchain:

| Package | Version | Requirement | Result |
|---|---|---|---|
| `react` | 19.3.1 | — | — |
| `react-dom` | 19.3.1 | `react@^19.3.1` | satisfied |
| `@types/react` | 19.3.3 | — | — |
| `@types/react-dom` | 19.3.0 | `@types/react@^19.3.0` | satisfied |
| `@vitejs/plugin-react` | 6.3.1 | `vite@^8.0.0` | satisfied by Vite 8.4.2 |
| `vite` | 8.4.2 | — | — |
| `typescript` | 6.0.3 | — | type-check and build pass |

`npm ls` reports no unmet peer dependencies. React 18 would require downgrading
the DOM client types and the Vite React plugin together, with no benefit to
Phase 0.

## Consequences

- The implementation deviates from the literal React 18 version in
  architecture §6. This ADR is the record of that accepted deviation; the
  architecture document itself is unchanged.
- Future UI modules (TanStack Query, React Router, Radix, Tailwind) must support
  React 19 before being adopted.
- The lockfile already resolves the verified versions; no `package-lock.json`
  change was required.
