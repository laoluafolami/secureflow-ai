import { Suspense, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link, NavLink, Outlet, useLocation } from "react-router-dom";

import { ThemeToggle } from "../../../components/ThemeToggle";
import {
  BrandMark,
  IconChevronLeft,
  IconClose,
  IconFinding,
  IconHistory,
  IconMenu,
  IconOverview,
  IconRemediation,
  IconRepository,
  IconSettings,
} from "../../../components/icons";
import { useAuth } from "../../auth/AuthProvider";
import { AccountMenu } from "./AccountMenu";
import { PreviewBadge } from "./primitives";

/**
 * The authenticated application shell.
 *
 * One sidebar + header composition shared by every dashboard screen. Navigation
 * uses real links (deep-linkable, Back works). On desktop the sidebar collapses
 * to an icon rail with portalled hover/focus tooltips; below 1080 px it is a
 * fixed icon rail, and below 760 px it becomes an off-canvas drawer with a
 * focusable close control, Escape handling and body scroll locking.
 *
 * The footer states plainly that no GitHub installation is connected, so the
 * shell never implies live ingestion.
 */

const SIDEBAR_STORAGE_KEY = "secureflow-sidebar";

function readSidebarCollapsed(): boolean {
  try {
    return window.localStorage.getItem(SIDEBAR_STORAGE_KEY) === "collapsed";
  } catch {
    return false;
  }
}

const NAV_GROUPS = [
  {
    label: "Monitor",
    items: [
      { to: "/dashboard", label: "Overview", icon: IconOverview },
      { to: "/repositories", label: "Repositories", icon: IconRepository },
      { to: "/scans", label: "Scan history", icon: IconHistory },
    ],
  },
  {
    label: "Respond",
    items: [
      { to: "/findings", label: "Findings", icon: IconFinding },
      { to: "/remediation", label: "Remediation", icon: IconRemediation },
    ],
  },
  {
    label: "Workspace",
    items: [{ to: "/settings", label: "Settings", icon: IconSettings }],
  },
] as const;

const TITLES: Readonly<Record<string, string>> = {
  "/dashboard": "Security overview",
  "/repositories": "Repositories",
  "/scans": "Scan history",
  "/findings": "Security findings",
  "/remediation": "Remediation",
  "/settings": "Settings",
};

function initials(name: string | null, email: string | undefined): string {
  const trimmed = name?.trim();
  if (trimmed) {
    return trimmed
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() ?? "")
      .join("");
  }
  return email?.[0]?.toUpperCase() ?? "?";
}

/** Neutral skeleton shown while a lazily loaded screen chunk arrives. */
function PagePending() {
  return (
    <div className="page-pending" role="status" aria-live="polite">
      <span className="sr-only">Loading screen…</span>
      <span className="page-pending__title" aria-hidden="true" />
      <span className="page-pending__line" aria-hidden="true" />
      <div className="page-pending__grid" aria-hidden="true">
        <span />
        <span />
        <span />
      </div>
    </div>
  );
}

export function DashboardShell() {
  const { pathname } = useLocation();
  const { profile, user } = useAuth();
  const [navigationOpen, setNavigationOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(readSidebarCollapsed);
  const [railViewport, setRailViewport] = useState(false);
  const [tooltip, setTooltip] = useState<{ label: string; top: number; left: number } | null>(
    null,
  );
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  // A route change always closes the drawer, including Back/Forward navigation.
  useEffect(() => {
    setNavigationOpen(false);
    setTooltip(null);
  }, [pathname]);

  // The collapse preference is a per-browser interface setting, never account
  // data, so localStorage is the right store. Failure is non-fatal.
  useEffect(() => {
    try {
      window.localStorage.setItem(
        SIDEBAR_STORAGE_KEY,
        collapsed ? "collapsed" : "expanded",
      );
    } catch {
      // Storage can be unavailable (private mode, policy); the UI still works.
    }
  }, [collapsed]);

  // Below 1080 px the stylesheet already forces an icon rail regardless of the
  // stored preference, so tooltips key off the viewport as well as the choice.
  useEffect(() => {
    if (typeof window.matchMedia !== "function") {
      return;
    }

    const query = window.matchMedia("(min-width: 761px) and (max-width: 1080px)");
    const sync = () => setRailViewport(query.matches);
    sync();
    query.addEventListener("change", sync);

    return () => query.removeEventListener("change", sync);
  }, []);

  useEffect(() => {
    if (!navigationOpen) {
      return;
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setNavigationOpen(false);
        menuButtonRef.current?.focus();
      }
    };

    document.addEventListener("keydown", onKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeButtonRef.current?.focus();

    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [navigationOpen]);

  const displayName = profile?.display_name?.trim() || "Your account";
  const email = user?.email ?? "";
  const title = TITLES[pathname] ?? "SecureFlow";
  // `collapsed` is the user's desktop preference; below 1080 px the viewport
  // forces the same rail, and the mobile drawer below 760 px stays expanded.
  const iconRail = collapsed || railViewport;
  const collapseLabel = collapsed ? "Expand sidebar" : "Collapse sidebar";

  function placeTooltip(label: string, target: HTMLElement) {
    const rect = target.getBoundingClientRect();
    setTooltip({ label, top: rect.top + rect.height / 2, left: rect.right + 12 });
  }

  /** Navigation labels are hidden (not just clipped) in the rail, so the icon
   *  gets a hover/focus tooltip that only makes sense while in rail mode. */
  function showNavTooltip(label: string, target: HTMLElement) {
    if (!iconRail) {
      return;
    }
    placeTooltip(label, target);
  }

  return (
    <div className={`shell${navigationOpen ? " shell--nav-open" : ""}${collapsed ? " shell--collapsed" : ""}`}>
      <button
        type="button"
        className="shell__scrim"
        aria-label="Close navigation"
        tabIndex={navigationOpen ? 0 : -1}
        onClick={() => setNavigationOpen(false)}
      />

      <aside className="sidebar" id="primary-sidebar" aria-label="Primary navigation">
        <div className="sidebar__top">
          <Link to="/dashboard" className="sidebar__brand" aria-label="SecureFlow AI overview">
            <span className="sidebar__mark">
              <BrandMark size={28} />
            </span>
            <span className="sidebar__wordmark" hidden={iconRail}>
              SecureFlow <span>AI</span>
            </span>
          </Link>
          <button
            ref={closeButtonRef}
            type="button"
            className="sidebar__close"
            aria-label="Close navigation"
            onClick={() => {
              setNavigationOpen(false);
              menuButtonRef.current?.focus();
            }}
          >
            <IconClose />
          </button>
        </div>

        <div className="sidebar__workspace" hidden={iconRail}>
          <span className="sidebar__workspace-label">Workspace</span>
          <span className="sidebar__workspace-name">Personal</span>
          <PreviewBadge>Preview</PreviewBadge>
        </div>

        <nav className="sidebar__nav" aria-label="Primary navigation">
          {NAV_GROUPS.map((group) => (
            <div className="nav-group" key={group.label}>
              <p className="nav-group__label" hidden={iconRail}>
                {group.label}
              </p>
              <ul>
                {group.items.map((item) => {
                  const Icon = item.icon;
                  return (
                    <li key={item.to}>
                      <NavLink
                        to={item.to}
                        className={({ isActive }) =>
                          `nav-item${isActive ? " is-active" : ""}`
                        }
                        aria-label={item.label}
                        onMouseEnter={(event) => showNavTooltip(item.label, event.currentTarget)}
                        onMouseLeave={() => setTooltip(null)}
                        onFocus={(event) => showNavTooltip(item.label, event.currentTarget)}
                        onBlur={() => setTooltip(null)}
                      >
                        <span className="nav-item__icon" aria-hidden="true">
                          <Icon />
                        </span>
                        <span className="nav-item__label" hidden={iconRail}>
                          {item.label}
                        </span>
                        <span className="nav-item__rail" aria-hidden="true" />
                      </NavLink>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>

        <div className="sidebar__footer">
          <button
            type="button"
            className="sidebar__collapse"
            aria-label={collapseLabel}
            aria-expanded={!collapsed}
            aria-controls="primary-sidebar"
            onMouseEnter={(event) => placeTooltip(collapseLabel, event.currentTarget)}
            onMouseLeave={() => setTooltip(null)}
            onFocus={(event) => placeTooltip(collapseLabel, event.currentTarget)}
            onBlur={() => setTooltip(null)}
            onClick={() => {
              setTooltip(null);
              setCollapsed((value) => !value);
            }}
          >
            <span className="sidebar__collapse-icon" aria-hidden="true">
              <IconChevronLeft />
            </span>
          </button>

          <div className="sidebar__status">
            <span className="sidebar__status-dot" aria-hidden="true" />
            <div hidden={iconRail}>
              <p>Preview workspace</p>
              <span>GitHub not connected</span>
            </div>
          </div>
          <Link to="/settings" className="sidebar__user" aria-label="Account settings">
            <span className="sidebar__avatar" aria-hidden="true">
              {initials(profile?.display_name ?? null, user?.email)}
            </span>
            <span className="sidebar__identity" hidden={iconRail}>
              <strong>{displayName}</strong>
              <span>{email}</span>
            </span>
          </Link>
        </div>
      </aside>

      <div className="shell__main">
        <header className="topbar">
          <button
            ref={menuButtonRef}
            type="button"
            className="topbar__menu"
            aria-label="Open navigation"
            aria-expanded={navigationOpen}
            aria-controls="primary-sidebar"
            onClick={() => setNavigationOpen(true)}
          >
            <IconMenu />
          </button>

          <div className="topbar__heading">
            <span className="topbar__crumb">SecureFlow</span>
            <span className="topbar__divider" aria-hidden="true">
              /
            </span>
            <span className="topbar__title">{title}</span>
          </div>

          <div className="topbar__actions">
            <span className="topbar__preview" title="Preview workspace">
              <span aria-hidden="true" /> Preview
            </span>
            <ThemeToggle />
            <AccountMenu initials={initials(profile?.display_name ?? null, user?.email)} />
          </div>
        </header>

        <main className="shell__content" id="main-content">
          <Suspense fallback={<PagePending />}>
            <div className="page" key={pathname}>
              <Outlet />
            </div>
          </Suspense>
        </main>
      </div>

      {tooltip
        ? createPortal(
            <div
              className="sidebar-tooltip"
              aria-hidden="true"
              style={{ top: tooltip.top, left: tooltip.left }}
            >
              {tooltip.label}
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
