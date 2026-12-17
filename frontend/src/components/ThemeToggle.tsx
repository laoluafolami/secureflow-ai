import { useTheme } from "../app/ThemeProvider";
import { IconMoon, IconSun } from "./icons";

/**
 * Theme switcher: a two-slot segmented control.
 *
 * Both icons are always visible and the thumb slides under the active one, so
 * the current state reads at a glance. The thumb is geometry-driven (one slot
 * wide, translated by exactly one slot plus the gap) rather than a guessed
 * pixel offset, which is what previously left the ring beside the icon instead
 * of around it.
 *
 * It is a real switch (`role="switch"`), so assistive technology announces
 * "Dark theme, switch, on/off" and Space/Enter toggle it. The icons are
 * decorative; the accessible name and `aria-checked` carry the state.
 */
export function ThemeToggle({ className }: { readonly className?: string }) {
  const { resolved, toggleTheme } = useTheme();
  const isDark = resolved === "dark";

  return (
    <button
      type="button"
      role="switch"
      aria-checked={isDark}
      aria-label="Dark theme"
      title={isDark ? "Switch to light theme" : "Switch to dark theme"}
      className={["theme-toggle", className ?? ""].filter(Boolean).join(" ")}
      onClick={toggleTheme}
    >
      <span className="theme-toggle__thumb" aria-hidden="true" />
      <span className="theme-toggle__option theme-toggle__option--sun" aria-hidden="true">
        <IconSun />
      </span>
      <span className="theme-toggle__option theme-toggle__option--moon" aria-hidden="true">
        <IconMoon />
      </span>
    </button>
  );
}
