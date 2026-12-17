# Phase 1 · T6 Login Visual Enhancement — Report

**Scope:** visual enhancement of the existing T6 sign-in / sign-up screen. No redesign, no
replacement of the T6 implementation, no new features, no new dependencies.

**Status:** complete and verified.

---

## 1. What changed

A decorative cybersecurity shield artwork now sits in the brand panel behind the marketing
copy. It is the only structural addition to the T6 screen.

- Luminous cyan shield outline with a central lock (body + shackle + keyhole).
- Circuit traces radiating from the shield edge, terminating in network nodes.
- Two slow orbit rings, roaming energy pulses along the shield outline.
- Floating security glyphs (key, fingerprint, shield-check), drifting particles, and
  vertical flowing data lines.
- Smooth entrance animation for the artwork, respecting `prefers-reduced-motion`.
- Interactive feedback on the existing controls: the card border brightens on
  `:focus-within`, the field underline extends on focus, the submit button lifts on hover
  and the trailing icon slides forward.

The palette stays on the established deep-ink / mint / violet theme, with cyan reserved for
the artwork, and all artwork inherits the existing type and theme system (light, dark, system).

## 2. Files

| File | Change |
| --- | --- |
| `frontend/src/features/auth/AuthShield.tsx` | **New.** 199-line decorative SVG/HTML artwork. `aria-hidden` throughout, no focusable elements. |
| `frontend/src/features/auth/AuthShield.test.tsx` | **New.** 3 tests: hidden from assistive tech; expected element counts (7 traces, 10 nodes, 12 particles, 3 glyphs); outline uses `pathLength=1`. |
| `frontend/src/features/auth/AuthShell.tsx` | Mounts `<AuthShield />` inside `.auth-brand__atmosphere`. |
| `frontend/src/styles/auth.css` | ~300 added lines: artwork styles, keyframes, two responsive blocks, focus/hover feedback. |

The T6 form logic (`AuthPage`, `SignInForm`, `SignUpForm`) and the router are untouched.

## 3. Layout decisions

- The shield is line art, not a filled illustration, so it can sit behind text without
  compromising headline contrast.
- Its left edge is masked and the whole group is shifted right, keeping the wordmark and
  headline on clean ground.
- At ≤1040 px the panel becomes a subdued watermark: particles, glyphs and data streams are
  hidden, and the shield is repositioned so the lock remains fully visible on a 390 px
  viewport.
- The three security glyphs were moved clear of the DEVSECOPS tag and assurance list.

## 4. Constraints honoured

- **No password-reset link, button, screen or workflow was added** (grep-verified against
  reset/forgot/recover patterns).
- No new npm dependencies; the artwork is hand-built SVG/CSS.
- Animation is decorative only — no scanning, policy or auth behaviour depends on it.

## 5. Verification

| Check | Result |
| --- | --- |
| `npm run check` (lint + typecheck + tests) | exit 0 |
| Test suite | 140 tests across 15 files, all passing |
| `npm run build:frontend` | exit 0 — CSS 77.36 kB (gzip 14.52 kB), JS 736.09 kB (gzip 210.23 kB) |
| Reduced motion | animations resolve to `1e-06s`; final static shield visible |
| Desktop 1440×960, light + dark | inspected in Chrome |
| Mobile 390×844, light + dark | inspected in Chrome; lock fully in frame |
| Interactions | focus border change, underline extension, button hover lift, icon slide confirmed |
| Sign-in smoke test | `/sign-in` → `/dashboard`, 0 console errors |

## 6. Limitations

- Verification was visual inspection in headless Chrome at three widths plus automated
  tests; no real-device or Safari/Firefox pass.
- The build still emits the pre-existing single-chunk >500 kB warning (now 736 kB).
- The artwork adds ~300 lines of static CSS to the shared auth stylesheet; no runtime cost
  beyond CSS animations.
