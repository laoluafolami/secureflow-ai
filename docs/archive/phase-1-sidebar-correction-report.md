# Phase 1 · Dashboard Sidebar Collapse and Layout Correction — Report

**Scope:** focused refinement of the existing authenticated shell — collapsed sidebar,
collapse control, header/account-menu layout, transitions, responsive behaviour and tests.
No redesign, no backend, database, auth or policy change, and no change to T7.

**Status:** complete and verified locally. All required commands pass.

---

## 1. Root cause

Three separate defects combined to produce the reported symptoms.

1. **No desktop collapsed state existed.** `.shell--collapsed` only redefined
   `--sf-sidebar-width: 84px`. The rules that hide the wordmark, workspace card, section
   headings, nav labels and identity lived *only* inside
   `@media (max-width: 1080px)`. On a desktop viewport the sidebar therefore shrank to
   84 px while still rendering full-size labels and headings inside it, so text clipped at
   the sidebar edge, labels wrapped, and `.sidebar { overflow-y: auto }` allowed horizontal
   distortion rather than a clean rail.
2. **The collapse control had no styling at all.** `sidebar__collapse`,
   `sidebar__collapse-icon` and `sidebar__collapse-label` did not appear anywhere in the
   stylesheets. The browser rendered a default rectangular button whose content
   (`<IconChevronLeft />` + the visible word "Collapse"/"Expand") could not fit in an
   84 px sidebar — hence the long "Expand" button, and the text's minimum content width was
   itself an overflow source.
3. **The account flyout had no styling either.** `topbar__account-wrap` and every
   `.account-menu*` class were unstyled, so the opened menu was a normal-flow block inside
   the flex `.topbar`. Opening it stretched the header row, pushed the preview indicator and
   theme control, and visually overlapped the header. `.sidebar-tooltip` was also unstyled,
   so the portalled tooltip rendered as plain body text at the document origin.

## 2. Changes

### `frontend/src/features/dashboard/components/DashboardShell.tsx`

- Collapse control is now **icon-only**: the visible label span was removed, so the control
  is a compact square with a single directional panel chevron. The icon rotates 180° when
  collapsed (CSS), and the accessible name follows state
  (`Collapse sidebar` / `Expand sidebar`), keeping `aria-expanded` and `aria-controls`.
- The control shows a tooltip on hover **and** on keyboard focus in both states; nav items
  show tooltips while in rail mode only (hover or focus).
- Tooltip logic split into `placeTooltip` (position only) and `showNavTooltip` (rail-gated).
- Rail detection: `collapsed` (the user's stored preference) or a
  `(min-width: 761px) and (max-width: 1080px)` `matchMedia` listener, so the tablet rail
  behaves like the collapsed rail for tooltips without affecting the mobile drawer.
- Rail state is now expressed in the DOM as well as CSS: the wordmark, workspace card,
  section headings, nav labels, status text and identity get `hidden={iconRail}`. Nothing is
  left clipped or partially visible, and the hidden text is also removed from the
  accessibility tree.
- Nav links carry an explicit `aria-label` equal to their visible label, so each icon-only
  link keeps an accessible name at every width.

### `frontend/src/styles/dashboard.css`

- `.shell--collapsed` now sets a 72 px rail; `.sidebar` gained `overflow-x: hidden`.
- New desktop/tablet collapsed block (`@media (min-width: 761px)`): branding text, workspace
  card, headings, labels, status text and identity removed; icons centred with equal row
  heights; group separators added; active `nav-item__rail` moved to the rail edge; footer
  centred. The mobile drawer is deliberately outside this block.
- `.nav-item__label` is nowrap with ellipsis and `min-width: 0` so it can never wrap or
  force overflow.
- New `.sidebar__collapse` rules: 2.15 rem square, themed border/background, hover tint,
  `:active` scale, `:focus-visible` ring, and a 300 ms icon rotation.
- New `.topbar__account-wrap` (positioned) and `.account-menu*` rules: absolutely positioned
  under the trigger, right-aligned, `var(--sf-surface-solid)` background in both themes,
  item hover/focus states, error style, `sf-menu-in` 160 ms open animation with
  `transform-origin: top right`.
- New `.sidebar-tooltip` rules: `position: fixed`, vertically centred on the target row,
  mono type, `pointer-events: none`, `sf-tooltip-in` 140 ms fade/slide.
- `@media (max-width: 1080px)`: rail width 72 px, collapse control hidden (the viewport
  already forces a rail there).
- Mobile fix: `.nav-group` in the `≤ 760 px` block now resets `justify-items: normal`.
  `justify-items` is inherited and Chrome applies `justify-self` alignment to block-level
  boxes, so the rail's `justify-items: center` was shrink-wrapping and centring drawer
  section headings. Caught during the browser check, not by the tests.

### `frontend/src/features/dashboard/components/DashboardShell.test.tsx`

Eight new tests (12 total in the file):

- expanded state shows nav labels and all three section headings;
- collapse control is icon-only, keeps a square-ish accessible name pair, flips
  `aria-label`/`aria-expanded` and writes the preference;
- collapsed state marks every label, heading, the wordmark and the identity `hidden`, keeps
  the icon and the active `aria-current`;
- navigation works in both states;
- collapsed state is restored from `localStorage` and survives a route change;
- rail tooltip appears on hover and on keyboard focus and clears on leave/blur;
- the collapse control tooltips correctly in both states.

### `frontend/src/app/router.test.tsx`

One pre-existing lazy-chunk race (the "returns an authenticated user to the path they
originally attempted" test) now awaits `findByRole` instead of a synchronous `getByRole`,
matching the two neighbouring tests repaired earlier. Assertions unchanged; this test is not
related to the sidebar and no source outside the test was touched.

### Persistence

The existing `localStorage` key `secureflow-sidebar` (`expanded` | `collapsed`) is retained
as-is; no new dependency and no account-level storage. Read failures fall back to expanded
and write failures are non-fatal.

## 3. Behaviour

**Expanded (desktop):** 264 px sidebar, branding, workspace preview card, section headings,
icon + label navigation, active indicator, status text, identity, and a compact square
chevron control above the status area.

**Collapsed (desktop):** 72 px rail. Icon only, vertically consistent, centred; headings,
labels, branding text, workspace card, status text and identity absent from layout *and*
from the accessibility tree; status dot kept as the connection signal; active item keeps its
background and left rail; the same control now shows a rotated chevron, the name
"Expand sidebar" and a `title`-equivalent tooltip.

**Header/content:** the shell stays a flex row, so the sidebar's width transition resizes the
main column continuously instead of jumping a grid track. `.shell__main` keeps
`min-width: 0`, and the topbar is untouched in structure — its breadcrumb, preview pill,
theme control and account trigger keep their positions because the account menu is now an
absolute popover rather than a flex sibling.

## 4. Responsive

- **Desktop (≥ 1081 px):** collapsible expanded sidebar or 72 px rail, per preference.
- **Tablet (761–1080 px):** 72 px icon rail enforced by viewport; tooltips follow rail mode;
  the collapse control is hidden because the viewport already decides the layout.
- **Mobile (≤ 760 px):** unchanged off-canvas drawer — full labels and headings, scrim,
  close control, Escape handling, body scroll lock, route-change close.

## 5. Accessibility and animation

- Accessible names: compact control announces "Collapse sidebar"/"Expand sidebar" and
  exposes `aria-expanded`/`aria-controls`; icon links carry explicit labels at every width.
- Tooltips: hover and keyboard focus, portalled, `aria-hidden` (they duplicate the accessible
  name), non-interactive.
- Motion: 300 ms width/flex-basis/padding, 300 ms chevron rotation, 160 ms menu, 140 ms
  tooltip, 140 ms control press; the existing global
  `@media (prefers-reduced-motion: reduce)` rule collapses every transition and animation to
  ~0 ms, so reduced-motion support is inherited rather than re-implemented.

## 6. Verification

| Check | Result |
| --- | --- |
| `npm run check` (lint, typechecks, config/health/secrets/client/build-secret suites, frontend tests, Deno check/lint/fmt) | exit 0 |
| `npm --prefix frontend run test` | 147 passed, 15 files |
| `npm --prefix frontend run test -- src/features/dashboard/components/DashboardShell.test.tsx` | 12 passed |
| `npm --prefix frontend run typecheck` | exit 0 |
| `npm run build:frontend` | exit 0 (698.63 kB bundle, existing chunk-size warning only) |

**Browser verification:** the app itself needs a Supabase session, so I checked the shell in
headless Chrome against the real `tokens.css`, `base.css` and `dashboard.css` with markup
mirroring `DashboardShell` (same classes, same `hidden` attributes) in a throwaway harness
that has since been deleted. Screenshots reviewed at 1440×900 (expanded, collapsed, account
menu open, dark and light themes), 900 px (tablet rail) and a narrow viewport (drawer open).

What that confirmed: the collapsed rail is a clean icon-only 72 px column with no clipped
text, the active indicator is visible, the footer control is a compact square chevron and
rotates, the account menu is anchored below the trigger without stretching the header, the
main column widens as the rail narrows, and the mobile drawer still shows full labels.

**Limitations of that check:** the harness is not the running app, so I did not exercise the
real router state, session, or all six dashboard screens in a browser; the dashboard pages
themselves were not modified. CSS-driven hiding is verified by the harness plus the `hidden`
attribute assertions, not by a stylesheet-aware unit test (jsdom does not apply the app's
CSS).

## 7. Remaining issues

- The collapse control is hidden between 761 and 1080 px by design; a user who wants the
  expanded sidebar on a tablet cannot get it until the viewport grows past 1080 px.
- Tooltips are rendered inside a screen-edge-unaware portal at `rect.right + 12`; on a
  right-to-left or heavily zoomed layout they would need clamping.
- `npm run check` surfaced one flaky lazy-chunk test in `router.test.tsx`, which is now
  awaited like its siblings; it remains timing-based rather than deterministic.

## 8. Prohibited actions — confirmation

- The architecture baseline in `docs/archive/architecture-review-v3.2.md` was not modified.
- No backend code, Edge Function, database schema, RLS policy, authentication or security
  configuration was changed.
- T7 (`scripts/lib/build-secret-checks.mjs`, `scripts/verify-build-secrets.mjs`,
  `tests/build-secrets.test.mjs`, its `package.json` entries and CI steps) was not altered.
- No password-reset functionality was added.
- No dependency was added or upgraded.
- T8, T9 and T10 were not implemented as part of this task.
- The existing design language, both themes, and all existing dashboard functionality are
  preserved.
