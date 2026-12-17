import { useEffect, useId, useRef, useState } from "react";
import { Link } from "react-router-dom";

import { IconLogOut, IconSettings, IconShield } from "../../../components/icons";
import { useAuth } from "../../auth/AuthProvider";

type MenuPhase = "closed" | "open" | "closing";

/**
 * Topbar account flyout.
 *
 * The trigger is a real menu button (`aria-haspopup="menu"`), the flyout is a
 * `role="menu"` of `menuitem`s, and focus moves into the menu on open. Arrow
 * keys cycle the items, Escape closes and restores focus to the trigger, and a
 * pointer press outside closes it.
 *
 * Closing is a short fade-and-slide out rather than an instant removal: the
 * menu stays mounted for the length of that animation and is then unmounted, so
 * the exit is visible without leaving a stale menu in the accessibility tree.
 * The animation is CSS-driven, so it collapses to a single frame under
 * `prefers-reduced-motion`.
 */
export function AccountMenu({ initials }: { readonly initials: string }) {
  const { signOut } = useAuth();
  const [phase, setPhase] = useState<MenuPhase>("closed");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const buttonId = useId();
  const menuId = useId();
  const open = phase === "open";

  function openMenu() {
    setPhase("open");
  }

  function closeMenu() {
    setPhase((current) => (current === "open" ? "closing" : current));
  }

  // The animation ends the exit in a browser; the timer covers environments
  // that never run it (reduced motion, background tabs, tests).
  useEffect(() => {
    if (phase !== "closing") {
      return;
    }
    const timer = window.setTimeout(() => setPhase("closed"), 220);
    return () => window.clearTimeout(timer);
  }, [phase]);

  useEffect(() => {
    if (!open) {
      return;
    }

    const items = () =>
      Array.from(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);

    items()[0]?.focus();

    const onPointerDown = (event: PointerEvent) => {
      if (!wrapRef.current?.contains(event.target as Node)) {
        closeMenu();
      }
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeMenu();
        buttonRef.current?.focus();
        return;
      }

      if (event.key === "Tab") {
        // Let focus leave naturally; the menu is not modal.
        closeMenu();
        return;
      }

      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const list = items();
        if (list.length === 0) {
          return;
        }
        const current = list.indexOf(document.activeElement as HTMLElement);
        const next =
          event.key === "ArrowDown"
            ? (current + 1) % list.length
            : (current - 1 + list.length) % list.length;
        list[next]?.focus();
      }
    };

    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);

    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  async function handleSignOut() {
    if (busy) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const problem = await signOut();
      if (problem) {
        setError("We could not sign you out. Try again.");
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="topbar__account-wrap" ref={wrapRef}>
      <button
        ref={buttonRef}
        id={buttonId}
        type="button"
        className={`topbar__account${open ? " is-open" : ""}`}
        aria-label="Account menu"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => {
          if (open) {
            closeMenu();
          } else {
            openMenu();
          }
        }}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown") {
            event.preventDefault();
            openMenu();
          }
        }}
      >
        <span className="topbar__avatar" aria-hidden="true">
          {initials || "?"}
        </span>
      </button>

      {phase !== "closed" ? (
        <div
          ref={menuRef}
          id={menuId}
          role="menu"
          aria-labelledby={buttonId}
          className={`account-menu${phase === "closing" ? " account-menu--closing" : ""}`}
          onAnimationEnd={(event) => {
            if (event.target === event.currentTarget && phase === "closing") {
              setPhase("closed");
            }
          }}
        >
          <p className="account-menu__eyebrow">Account</p>
          <Link
            role="menuitem"
            to="/settings"
            className="account-menu__item"
            onClick={closeMenu}
          >
            <span className="account-menu__icon" aria-hidden="true">
              <IconSettings />
            </span>
            <span className="account-menu__text">
              <strong>Account settings</strong>
              <span>Theme, profile and session</span>
            </span>
          </Link>
          <Link role="menuitem" to="/profile" className="account-menu__item" onClick={closeMenu}>
            <span className="account-menu__icon" aria-hidden="true">
              <IconShield />
            </span>
            <span className="account-menu__text">
              <strong>Profile page</strong>
              <span>Standalone account screen</span>
            </span>
          </Link>
          <button
            type="button"
            role="menuitem"
            className="account-menu__item"
            onClick={handleSignOut}
            disabled={busy}
            aria-busy={busy || undefined}
          >
            <span className="account-menu__icon" aria-hidden="true">
              <IconLogOut />
            </span>
            <span className="account-menu__text">
              <strong>{busy ? "Signing out…" : "Sign out"}</strong>
              <span>End this browser session</span>
            </span>
          </button>
          {error ? (
            <p className="account-menu__error" role="alert">
              {error}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
