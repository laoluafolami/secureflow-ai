import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { IconClose } from "../../../components/icons";

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([type='hidden'])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
].join(",");

/**
 * Right-hand slide-in detail panel (dashboard task).
 *
 * Keyboard model: focus moves to the close control on open, Tab and Shift+Tab
 * cycle inside the panel (wrapping at both ends), Escape closes it, and focus
 * returns to the element that opened it. The panel is a labelled modal dialog
 * and background scrolling is locked while it is open. Motion is CSS-driven and
 * suppressed under `prefers-reduced-motion`.
 *
 * Closing keeps the panel mounted for one short exit animation instead of
 * vanishing between frames; it is removed from the accessibility tree when that
 * animation ends (or immediately, when the 200 ms timer wins on a device that
 * does not run it).
 */
export function DetailDrawer({
  open,
  onClose,
  title,
  eyebrow,
  children,
  footer,
}: {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly title: string;
  readonly eyebrow: string;
  readonly children: ReactNode;
  readonly footer?: ReactNode;
}) {
  const titleId = useId();
  const drawerRef = useRef<HTMLElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const lastFocused = useRef<HTMLElement | null>(null);
  const [rendered, setRendered] = useState(open);
  const [closing, setClosing] = useState(false);

  // `open` is controlled from outside, so the exit has to be observed here: a
  // false `open` starts the exit, and the timer ends it. Re-opening mid-exit
  // cancels the timer and shows the panel again from its current position.
  useEffect(() => {
    if (open) {
      setRendered(true);
      setClosing(false);
      return;
    }

    if (!rendered) {
      return;
    }

    setClosing(true);
    const timer = window.setTimeout(() => {
      setRendered(false);
      setClosing(false);
    }, 200);

    return () => window.clearTimeout(timer);
  }, [open, rendered]);

  useEffect(() => {
    if (!open) {
      return;
    }

    lastFocused.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeRef.current?.focus();
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const focusable = () =>
      Array.from(drawerRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR) ?? []).filter(
        (element) => element.getAttribute("aria-hidden") !== "true",
      );

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }

      if (event.key !== "Tab") {
        return;
      }

      const items = focusable();
      if (items.length === 0) {
        event.preventDefault();
        drawerRef.current?.focus();
        return;
      }

      const first = items[0]!;
      const last = items[items.length - 1]!;
      const active = document.activeElement;
      const inside = drawerRef.current?.contains(active as Node | null) ?? false;

      if (!inside) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
        return;
      }

      if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", onKeyDown);

    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
      lastFocused.current?.focus();
    };
  }, [onClose, open]);

  if (!rendered) {
    return null;
  }

  // Portalled to <body>: the page wrapper animates a transform, which would
  // otherwise become the containing block for this fixed overlay and leave the
  // sidebar and header outside the scrim.
  return createPortal(
    <div className={`drawer-layer${closing ? " drawer-layer--closing" : ""}`}>
      <button
        type="button"
        className="drawer-scrim"
        aria-label="Close details"
        tabIndex={-1}
        onClick={onClose}
      />
      <aside
        ref={drawerRef}
        className="drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        <header className="drawer__head">
          <div>
            <p className="drawer__eyebrow">{eyebrow}</p>
            <h2 id={titleId}>{title}</h2>
          </div>
          <button
            ref={closeRef}
            type="button"
            className="drawer__close"
            aria-label="Close details"
            onClick={onClose}
          >
            <IconClose />
          </button>
        </header>
        <div className="drawer__body">{children}</div>
        {footer ? <footer className="drawer__foot">{footer}</footer> : null}
      </aside>
    </div>,
    document.body,
  );
}
