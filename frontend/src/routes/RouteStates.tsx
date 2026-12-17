import { Link } from "react-router-dom";

import { Button } from "../components/Button";

/**
 * Route-level status screens (plan T5/T6).
 *
 * Deliberately small: the dashboard phase owns the application shell. These use
 * the shared tokens so they never look like an unstyled fallback.
 */

/** Shown while the initial session is resolved; never a redirect (no flash). */
export function RouteLoading() {
  return (
    <main className="route-state">
      <p className="route-state__loader" role="status" aria-live="polite">
        Loading your session…
      </p>
    </main>
  );
}

/**
 * Shown when the session or the profile could not be loaded. The provider's
 * message is already safe for display; no raw database or token text reaches
 * this screen.
 */
export function RouteError({ message }: { readonly message: string | null }) {
  return (
    <main className="route-state" role="alert">
      <h1>We could not load your workspace</h1>
      <p>{message ?? "Something went wrong. Please try again."}</p>
      <Button variant="primary" onClick={() => window.location.reload()}>
        Try again
      </Button>
    </main>
  );
}

/** Fallback for unknown paths, inside or outside the authenticated area. */
export function RouteNotFound() {
  return (
    <main className="route-state">
      <h1>Page not found</h1>
      <p>The page you requested does not exist.</p>
      <Link className="btn btn--quiet" to="/dashboard">
        Return to dashboard
      </Link>
    </main>
  );
}
