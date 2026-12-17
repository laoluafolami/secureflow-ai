import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";

/**
 * Light/dark theme state (plan T6).
 *
 * `system` follows the OS preference and keeps following it until the user
 * picks a theme explicitly. The choice is stored in localStorage; the same key
 * is read by the inline bootstrap script in `index.html`, so the first paint
 * already has the correct theme and never flashes the wrong background.
 */

export type ThemePreference = "light" | "dark" | "system";
export type ResolvedTheme = "light" | "dark";

export const THEME_STORAGE_KEY = "secureflow-theme";

export interface ThemeContextValue {
  readonly preference: ThemePreference;
  readonly resolved: ResolvedTheme;
  setPreference(preference: ThemePreference): void;
  /** Switches to the opposite of the currently resolved theme. */
  toggleTheme(): void;
}

const ThemeContext = createContext<ThemeContextValue | undefined>(undefined);

type DocumentWithViewTransition = Document & {
  startViewTransition?: (callback: () => void) => { finished: Promise<void> };
};

/**
 * Applies a theme change as one cross-fade instead of a per-property repaint.
 *
 * Colours are driven by CSS custom properties, which do not animate, so a plain
 * state change snaps every surface at once. The View Transition API captures
 * the old and new theme and cross-fades them, which stays smooth with gradients,
 * shadows and charts and cannot produce an unreadable half-applied state. Where
 * the API is unavailable, or the user prefers reduced motion, the change is
 * applied directly — the theme still switches, it just does not animate.
 */
function applyThemeChange(commit: () => void) {
  const doc = document as DocumentWithViewTransition;
  const reduceMotion =
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  if (typeof doc.startViewTransition !== "function" || reduceMotion) {
    commit();
    return;
  }

  doc.startViewTransition(() => {
    // The callback must have painted the new theme before the API snapshots it.
    flushSync(commit);
  });
}

function readStoredPreference(): ThemePreference {
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    return stored === "light" || stored === "dark" || stored === "system" ? stored : "system";
  } catch {
    // Storage can be unavailable (private mode, blocked cookies); system default.
    return "system";
  }
}

function systemTheme(): ResolvedTheme {
  if (typeof window.matchMedia !== "function") {
    return "dark";
  }
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function ThemeProvider({ children }: { readonly children: ReactNode }) {
  const [preference, setPreferenceState] = useState<ThemePreference>(readStoredPreference);
  const [system, setSystem] = useState<ResolvedTheme>(systemTheme);

  useEffect(() => {
    if (typeof window.matchMedia !== "function") {
      return;
    }
    const query = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = (event: MediaQueryListEvent) => {
      setSystem(event.matches ? "dark" : "light");
    };
    query.addEventListener("change", onChange);
    return () => {
      query.removeEventListener("change", onChange);
    };
  }, []);

  const resolved: ResolvedTheme = preference === "system" ? system : preference;

  useEffect(() => {
    document.documentElement.dataset.theme = resolved;
    document.documentElement.style.colorScheme = resolved;
  }, [resolved]);

  const setPreference = useCallback((next: ThemePreference) => {
    applyThemeChange(() => {
      setPreferenceState(next);
      try {
        window.localStorage.setItem(THEME_STORAGE_KEY, next);
      } catch {
        // A blocked storage write must not break the visible theme switch.
      }
    });
  }, []);

  const toggleTheme = useCallback(() => {
    setPreference(resolved === "dark" ? "light" : "dark");
  }, [resolved, setPreference]);

  const value = useMemo<ThemeContextValue>(
    () => ({ preference, resolved, setPreference, toggleTheme }),
    [preference, resolved, setPreference, toggleTheme],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const context = useContext(ThemeContext);

  if (context === undefined) {
    throw new Error("useTheme must be used within a ThemeProvider.");
  }

  return context;
}
