# SecureFlow AI — Theme toggle, account control and animation refinement

- **Date:** 2026-12-10
- **Scope:** Header theme switch, account avatar/dropdown, and visible motion across the authenticated app
- **Status:** Complete. 158 frontend tests pass (15 files); `npm run check` and `npm run build:frontend` exit 0; 27/27 browser checks passed against the running app with a real local Supabase session, with zero console errors.

## 1. Root cause of the theme toggle display problem

The control had two independent defects, both visible in the header:

1. **The thumb was positioned by a guessed pixel offset.** `.theme-toggle__track` lived outside the flow and moved with a fixed `translateX(1.55rem)`, while the icons were laid out by `inline-flex` with their own padding and gap. Measured in the running app, the two icon centres were **33.6 px** apart but the thumb only travelled **24.8 px**, so the highlight ring sat ~9 px to the left of the moon in dark mode and visually clipped against the pill edge.
2. **The active state was colour-only and the geometry was not tied to the icons.** Both icons were always in the flex row, so the ring could never be guaranteed to sit under the active one at different zoom levels or when the header reflowed.

The account control had a separate, similarly concrete cause: **`.topbar__account` never reset the user-agent button chrome.** The browser still applied its default `2px` border and `1px 6px` padding, so the 2.1 rem avatar was placed inside a padded, bordered 2.15 rem button and overflowed to the right — the doubled, off-centre circle seen in the header. `.topbar__avatar` also declared `border-color` without ever declaring a border.

## 2. Theme toggle changes

`frontend/src/components/ThemeToggle.tsx` now renders a **two-slot segmented switch**:

- a decorative thumb, then one slot per icon (sun, moon), all inside a single `role="switch"` button;
- the accessible name is `Dark theme`, `aria-checked` reports the resolved theme, and `title` explains the next action (“Switch to dark theme” / “Switch to light theme”);
- the icons are `aria-hidden`; the switch name and state carry the meaning.

`frontend/src/styles/base.css` replaces the old rules with geometry-driven ones:

| Requirement | Implementation |
|---|---|
| Visible light and dark states | Two equal slots; the active icon turns accent-coloured and straightens/scale-normalises, the inactive one stays muted and tilted |
| Centred icons | `grid-template-columns: 1.7rem 1.7rem`, each slot a fixed 1.7 rem grid cell with `place-items: center` |
| Centred thumb | Thumb is exactly one slot, positioned at the padding origin and translated by `calc(slot + gap)` — no guessed pixels |
| Consistent dimensions | `height = slot + 2 × padding + 2px border`; measured 64.7 × 35.6 px at desktop, tablet and mobile |
| Background / border / contrast | `--sf-surface-raised` pill with a `--sf-line` border, accent-soft thumb with an inset accent ring, both themes |
| Smooth thumb movement | `transform 300ms var(--sf-ease-out)` |
| Hover / focus / pressed | Border and surface lift on hover, accent ring on `:focus-visible`, `scale(0.96)` on `:active` |
| No overlap/clipping | Thumb lives inside the padding box; measured centre delta to the active icon is 0 px (x) and 0.02 px (y) |

## 3. Account avatar and dropdown changes

**Avatar.** `.topbar__account` is now a fully reset 2.45 rem circle (`padding: 0; border: 0; background: transparent`), and `.topbar__avatar` is a 2.1 rem circle with a theme-aware accent gradient, real 1 px `--sf-line-strong` border, mono initials, and an accent ring on hover/open. Measured avatar-to-trigger centre delta is **0 px** in both axes. Initials come from the existing `initials()` helper (display name, then email); `AccountMenu` falls back to `?` when nothing is available. The button keeps `aria-label="Account menu"`, `aria-haspopup="menu"` and `aria-expanded`.

**Dropdown.** The flyout still anchors to its trigger (`position: absolute; top: calc(100% + 0.55rem); right: 0`), so it floats above the page and cannot stretch the header. Motion is now two-phase:

- entry `sf-menu-in` (170 ms fade + slide + scale from the top-right origin);
- exit `sf-menu-out` (130 ms fade + slide up), with the menu staying mounted for that frame-run (`account-menu--closing`, `pointer-events: none`) and then unmounting — either on `animationend` or on a 220 ms fallback timer;
- preserved behaviour: Arrow Up/Down cycling, focus into the first item on open, Escape closes and returns focus to the trigger, Tab closes, outside pointer press closes, and the Profile / Settings / Sign-out actions are unchanged.

## 4. Animations implemented

| Area | What now animates | Where |
|---|---|---|
| Theme change | Whole-app cross-fade via the View Transitions API, wrapped around the existing `setPreference` with `flushSync` | `app/ThemeProvider.tsx`, `styles/base.css` |
| Page transitions | 380 ms fade + 16 px rise on every route change, keyed on `pathname` | `styles/dashboard.css`, `DashboardShell` |
| Section stagger | Existing `sf-section-in` kept and verified at 40–160 ms per section across all six screens | `styles/dashboard.css` |
| Metric values | Stat values and progress-ring labels settle in (fade + 10 px rise, 80 ms delay) | `styles/dashboard.css` |
| Navigation | Row nudges 2 px and its icon lifts 1.08× on hover, colour transitions on active/hover | `styles/dashboard.css` |
| Press feedback | Filter chips, theme options, segmented options scale to 0.97; header menu button, drawer close and sidebar close scale to 0.94 | `styles/dashboard.css` |
| Account dropdown | Fade-and-slide in **and out** | `AccountMenu.tsx`, `styles/dashboard.css` |
| Detail drawer | Slide-in preserved; new slide-out + scrim fade-out before unmount | `DetailDrawer.tsx`, `styles/dashboard.css` |
| Charts | Sparkline stroke draw, trend-line draw, critical-line fade, severity-bar growth, progress-ring draw (existing, re-verified in the browser) | `styles/dashboard.css` |
| Status indicators | Existing pulsing scan/status dots and preview dot retained | `styles/dashboard.css` |

Deliberately **not** animated: table text, form labels, the sidebar collapse rail (left untouched), and anything whose motion would not communicate hierarchy, interaction or a state change.

## 5. Files changed

Modified:

- `frontend/src/components/ThemeToggle.tsx` — two-slot markup, decorative icons, unchanged switch semantics.
- `frontend/src/styles/base.css` — new toggle geometry/states, View Transition keyframes.
- `frontend/src/app/ThemeProvider.tsx` — theme change wrapped in `startViewTransition` (skipped for reduced motion / unsupported browsers).
- `frontend/src/features/dashboard/components/AccountMenu.tsx` — open/closing phases, exit animation with timer fallback, initials fallback.
- `frontend/src/styles/dashboard.css` — account trigger reset + avatar design, menu exit keyframes, drawer exit keyframes, page/value/nav/press refinement block.
- `frontend/src/features/dashboard/components/DetailDrawer.tsx` — kept-mounted closing phase.
- `frontend/src/app/theme.test.tsx` — new toggle tests (both options + thumb, tooltip copy, view-transition path, reduced-motion path).
- `frontend/src/features/dashboard/components/DashboardShell.test.tsx` — four account-menu tests.
- `frontend/src/features/dashboard/pages/FindingsPage.test.tsx` — drawer-close assertions now await the exit animation.
- This report.

No dependency, configuration or backend file changed.

## 6. Accessibility and performance

- The switch keeps `role="switch"`, `aria-checked`, a stable accessible name and a changing `title`; the icons are decorative, so nothing is announced twice.
- The account trigger keeps its label, `aria-haspopup`/`aria-expanded`/`aria-controls`; the menu keeps `role="menu"`/`menuitem`, roving focus and Escape restoration.
- The drawer keeps `role="dialog"`, `aria-modal`, focus trap, scroll lock and focus return; it is removed from the accessibility tree once closed.
- Focus indicators are still `:focus-visible` outlines with offset (2 px accent).
- Motion uses only `transform`/`opacity` (plus `background-color`/`border-color` colour transitions); no JavaScript animation loops, no new dependency, no content gated on animation completion.
- Reduced motion is honoured twice: the global `prefers-reduced-motion` rule collapses every duration to ~0, and `ThemeProvider` checks the same media query before starting a view transition, so reduced-motion users get an instant, flash-free switch instead of a cross-fade.
- Exit animations use a single short timer and clear it on unmount/reopen, so no stray state or leak remains.

## 7. Tests and results

| Command | Result |
|---|---|
| `npm run check` (lint, shared + frontend typecheck, Supabase verification, config/health/secrets/client/build-secret suites, frontend tests, Deno check/lint/fmt) | **exit 0** |
| Frontend suite | **158 passed / 15 files** |
| `npm run build:frontend` | **exit 0** (698.70 kB entry bundle, pre-existing chunk-size warning only) |

New coverage: both toggle options and the thumb within one switch; tooltip copy flipping after a switch; the view-transition path (one `startViewTransition` call, theme + storage committed); the reduced-motion path (no view transition, theme still applied); account trigger initials/`aria-expanded`; three menu items; Escape closes, returns focus and removes the menu after its exit; outside pointer press closes it; the drawer's asynchronous close.

## 8. Actual browser verification

Real app (`http://localhost:5173`), real local Supabase session, headless Chrome driven over the DevTools protocol — no mocks, no HTML harness. **27/27 checks passed; 0 console errors or uncaught exceptions.**

**Theme control**

| Check | Result |
|---|---|
| Light theme applied, switch reports `aria-checked="false"` | PASS |
| Dark theme applied, switch reports `aria-checked="true"` | PASS |
| Thumb centred on the active icon (light: Δ 0 px / 0.02 px; dark: Δ 0.03 px / 0.02 px) | PASS |
| Toggle size consistent: 64.7 × 35.6 px at 1440, 900 and 390 px | PASS |
| Dark choice survives a refresh | PASS |
| System preference follows an emulated light OS (stored `system`) and switches to dark when the OS flips, without another click | PASS |
| Theme change runs through a View Transition and lands on a complete theme | PASS |
| Reduced motion: page/value/thumb durations all `1e-06s`, theme still switches | PASS |

**Account control**

| Check | Result |
|---|---|
| Trigger has no user-agent border or padding; avatar concentric (Δ 0 px) | PASS |
| Avatar shows the signed-in initials | PASS |
| Menu opens with `sf-menu-in`, `aria-expanded="true"`, three `menuitem`s | PASS |
| Escape plays `sf-menu-out`, then the menu is removed and focus returns | PASS |
| Pointer press outside closes it (unit test) | PASS |
| Profile / Settings / Sign out actions preserved | PASS (browser + unit) |

**Animations**

All six screens were navigated and each reported `animation: sf-page-enter 0.38s` on `.page` and `sf-section-in` on its first section. The finding drawer opened with `sf-drawer-in` and closed through `drawer-layer--closing`. Filter chips, menus, tooltips and theme options were exercised. Light and dark were both inspected.

**Viewports and evidence**

- Desktop 1440×900 (DPR 1), tablet 900×800, mobile 390×844 (DPR 2, mobile emulation).
- Screenshots captured to a throwaway temp directory and inspected: `v01-header-light.png`, `v04-header-dark.png` (3× header crops), `v02/v05` dashboards, `v03-theme-transition-frame.png`, `v06-settings-theme-options.png`, `v07-account-menu.png`, `v08`–`v13` all six pages, `v14-drawer-open.png`, `v15-filter-active.png`, `v16-tablet.png`, `v17-mobile.png` plus header crops, `v18-reduced-motion.png`. A 3× left-edge crop confirmed the mobile header/content is clean and the sidebar is fully off-canvas (`translateX(-285.6px)`, scrim `display: none`). These artefacts live outside the repository and are not committed.

## 9. Remaining limitations

- System theme was verified by emulating `prefers-color-scheme`, not by changing an operating-system setting.
- The cross-fade relies on the View Transitions API; browsers without it (and reduced-motion users) get an instant switch by design, which was verified via the reduced-motion path.
- Animation quality was checked through computed animation names/durations and screenshots, not frame-by-frame performance traces; the properties used are compositor-friendly (`transform`, `opacity`) and no layout-thrashing animation was added.
- Tablet and mobile were checked for header alignment and overall composition; the full six-screen walkthrough was performed at desktop size.

## 10. Prohibited actions — confirmation

- The sidebar collapse/expand control and its implementation were **not modified**.
- The approved architecture baseline, backend code, database schema, RLS policies and Edge Functions were not touched.
- T7 build-secret guard files and CI integration were not modified.
- No password-reset functionality was added, and no dependency was introduced (`package.json` files unchanged).
- T8, T9 and T10 were not implemented.
- The post-login dashboard navigation correction is preserved (`/` and `/sign-in` → `/dashboard`, `/profile` still reachable with its Back to Dashboard link).
- Both themes and existing authentication/dashboard behaviour are intact.
- No commit, deploy or production change was made.
