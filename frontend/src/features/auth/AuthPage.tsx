import { Link } from "react-router-dom";

import { AuthShell } from "./AuthShell";
import { SignInForm } from "./SignInForm";
import { SignUpForm } from "./SignUpForm";

export type AuthMode = "sign-in" | "sign-up";

const COPY: Readonly<Record<AuthMode, { eyebrow: string; title: string; sub: string }>> = {
  "sign-in": {
    eyebrow: "Workspace access",
    title: "Welcome back.",
    sub: "Sign in with the email and password tied to your SecureFlow workspace.",
  },
  "sign-up": {
    eyebrow: "New workspace",
    title: "Start with a clean baseline.",
    sub: "Create your account with email and password. No external identity provider is involved.",
  },
};

/**
 * The public authentication route element (plan T6).
 *
 * Sign-in and registration are separate routes, so the switch is real
 * navigation (deep-linkable, Back works) rather than local state. `key={mode}`
 * remounts the card on change, which resets the form and plays the entry
 * transition instead of leaving stale errors behind.
 */
export function AuthPage({ mode }: { readonly mode: AuthMode }) {
  const copy = COPY[mode];

  return (
    <AuthShell>
      <div className="auth-card" key={mode}>
        <header className="auth-card__head">
          <p className="auth-card__eyebrow">{copy.eyebrow}</p>
          <h2>{copy.title}</h2>
          <p className="auth-card__sub">{copy.sub}</p>
        </header>

        <nav className="auth-mode" aria-label="Authentication mode" data-active={mode}>
          <span className="auth-mode__thumb" aria-hidden="true" />
          <Link
            to="/sign-in"
            className="auth-mode__option"
            aria-current={mode === "sign-in" ? "page" : undefined}
          >
            Sign in
          </Link>
          <Link
            to="/sign-up"
            className="auth-mode__option"
            aria-current={mode === "sign-up" ? "page" : undefined}
          >
            Create account
          </Link>
        </nav>

        {mode === "sign-in" ? <SignInForm /> : <SignUpForm />}
      </div>

      <p className="auth-panel__footnote">
        SecureFlow AI · findings only — source code never leaves your runner.
      </p>
    </AuthShell>
  );
}
