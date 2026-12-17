import { Navigate, Outlet, useLocation } from "react-router-dom";
import { useRef } from "react";

import { useAuth } from "../features/auth/AuthProvider";
import { RouteError, RouteLoading } from "./RouteStates";

/**
 * Route guards (plan T5).
 *
 * SECURITY NOTE — these guards are UX only. They decide what the browser
 * renders; they are not an access-control boundary. Row Level Security in
 * PostgreSQL is the security boundary, so a user who bypasses the router still
 * receives no row they are not entitled to.
 *
 * Guards read the session exclusively from `AuthProvider`; none of them calls
 * Supabase or loads a profile itself.
 */

export const SIGN_IN_PATH = "/sign-in";
/**
 * Default destination after authentication. The dashboard is the product's
 * landing surface; `/profile` remains a protected route reachable from the
 * account menu and settings.
 */
export const WORKSPACE_PATH = "/dashboard";

/**
 * Accepts only a same-origin absolute path as a post-sign-in destination, so a
 * crafted `?redirect=` value cannot turn the guard into an open redirect.
 */
export function safeRedirectTarget(raw: string | null): string | null {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//") || raw.includes("\\")) {
    return null;
  }
  return raw;
}

/** Blocks the authenticated area until a session is known to exist. */
export function ProtectedRoute() {
  const { status, error } = useAuth();
  const location = useLocation();
  // Distinguishes "arrived here without a session" from "signed out while
  // here". Only the first is an attempted destination worth preserving: after a
  // sign-out, preserving the page being left would send the next sign-in back
  // to it (for example `/profile`), which is exactly the wrong landing page.
  const hadSession = useRef(status === "authenticated");
  if (status === "authenticated") {
    hadSession.current = true;
  }

  // The initial session (and profile) is still resolving. Render status instead
  // of redirecting, so a returning user never flashes the sign-in route.
  if (status === "loading") {
    return <RouteLoading />;
  }

  // An error is not the same as "signed out": do not redirect, or a transient
  // failure would look like an expired session and lose the attempted path.
  if (status === "error") {
    return <RouteError message={error} />;
  }

  if (status === "unauthenticated") {
    if (hadSession.current) {
      return <Navigate to={SIGN_IN_PATH} replace />;
    }
    const attempted = `${location.pathname}${location.search}${location.hash}`;
    return (
      <Navigate to={`${SIGN_IN_PATH}?redirect=${encodeURIComponent(attempted)}`} replace />
    );
  }

  return <Outlet />;
}

/**
 * Keeps signed-in users out of authentication routes and returns them to the
 * path they originally attempted, once the guard above sent them to sign in.
 */
export function GuestOnlyRoute() {
  const { status, error } = useAuth();
  const location = useLocation();

  if (status === "loading") {
    return <RouteLoading />;
  }

  if (status === "error") {
    return <RouteError message={error} />;
  }

  if (status === "authenticated") {
    const requested = new URLSearchParams(location.search).get("redirect");
    return <Navigate to={safeRedirectTarget(requested) ?? WORKSPACE_PATH} replace />;
  }

  return <Outlet />;
}
