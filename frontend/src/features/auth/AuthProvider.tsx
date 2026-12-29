import type { AuthError, Session, User } from "@supabase/supabase-js";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { queryClient } from "../../app/queryClient";
import { ProfileQueryError, ensureProfile } from "../../lib/queries/profiles";
import type { Profile } from "../../lib/schemas/profile";
import { supabase } from "../../lib/supabaseClient";

/**
 * Session lifecycle (architecture §6; plan T4).
 *
 * One provider owns the Supabase session for the whole app:
 * - `getSession()` resolves the initial session on mount;
 * - `onAuthStateChange` keeps it current for sign-in, sign-out, token refresh
 *   and user switch;
 * - a profile is fetched (or idempotently created) as soon as a session exists;
 * - the TanStack Query cache is cleared on sign-out and on any user change;
 * - late async results from an older session/session generation are discarded.
 *
 * RLS remains the access-control boundary. Nothing here elevates privileges or
 * stores a service-role key; the browser client is reused unchanged.
 */

export type AuthStatus = "loading" | "authenticated" | "unauthenticated" | "error";

export interface SignUpResult {
  readonly error: AuthError | null;
  /**
   * True when Supabase created the account but returned no session because the
   * address still needs confirming. The UI must then ask the user to check
   * their inbox instead of pretending they are signed in.
   */
  readonly requiresEmailConfirmation: boolean;
}

export interface AuthContextValue {
  /** `loading` covers initial resolution and profile provisioning. */
  readonly status: AuthStatus;
  readonly session: Session | null;
  readonly user: User | null;
  readonly profile: Profile | null;
  /** A safe, displayable message; never a raw database or token value. */
  readonly error: string | null;
  /** Resolves with the Supabase error instead of throwing, so UI can render it. */
  signIn(email: string, password: string): Promise<AuthError | null>;
  /** Creates an account through Supabase Auth; profile provisioning is automatic. */
  signUp(email: string, password: string): Promise<SignUpResult>;
  signOut(): Promise<AuthError | null>;
  /**
   * Replaces the cached profile after this user's own update succeeded, so the
   * UI never shows a stale name without refetching it.
   */
  applyProfile(profile: Profile): void;
}

interface AuthSnapshot {
  status: AuthStatus;
  session: Session | null;
  user: User | null;
  profile: Profile | null;
  error: string | null;
}

const INITIAL_STATE: AuthSnapshot = {
  status: "loading",
  session: null,
  user: null,
  profile: null,
  error: null,
};

const SESSION_ERROR_MESSAGE = "Your session could not be loaded. Sign in again.";
const PROFILE_ERROR_MESSAGE = "Your profile could not be loaded. Try again.";

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

/** Maps a failure to a safe message; profile errors already carry safe text. */
function safeErrorMessage(error: unknown): string {
  if (error instanceof ProfileQueryError) {
    return error.message;
  }
  return PROFILE_ERROR_MESSAGE;
}

export function AuthProvider({ children }: { readonly children: ReactNode }) {
  const [state, setState] = useState<AuthSnapshot>(INITIAL_STATE);

  // The generation invalidates in-flight profile loads: incrementing it makes
  // every older result fail its guard, so a slow request for user A can never
  // commit after user B has signed in (or after sign-out/unmount).
  const generationRef = useRef(0);
  const userIdRef = useRef<string | null>(null);
  const sessionRef = useRef<Session | null>(null);
  const statusRef = useRef<AuthStatus>("loading");
  const profileRef = useRef<Profile | null>(null);
  const mountedRef = useRef(true);
  // Set once onAuthStateChange has delivered a session. A slower initial
  // `getSession()` must then not overwrite the newer event's result.
  const eventAppliedRef = useRef(false);

  const commit = useCallback((next: AuthSnapshot) => {
    statusRef.current = next.status;
    profileRef.current = next.profile;
    sessionRef.current = next.session;
    if (mountedRef.current) {
      setState(next);
    }
  }, []);

  const loadProfile = useCallback(
    async (session: Session, generation: number) => {
      try {
        const profile = await ensureProfile();
        if (!mountedRef.current || generation !== generationRef.current) {
          return;
        }
        commit({
          status: "authenticated",
          session,
          user: session.user,
          profile,
          error: null,
        });
      } catch (error) {
        if (!mountedRef.current || generation !== generationRef.current) {
          return;
        }
        if (error instanceof ProfileQueryError && error.code === "not_authenticated") {
          // A revoked or deleted account still has a cached local session.
          // Drop it locally so the user reaches the sign-in form instead of a
          // retry loop on the session-error screen.
          await supabase.auth.signOut({ scope: "local" });
          if (!mountedRef.current || generation !== generationRef.current) {
            return;
          }
          generationRef.current += 1;
          userIdRef.current = null;
          queryClient.clear();
          commit({
            status: "unauthenticated",
            session: null,
            user: null,
            profile: null,
            error: null,
          });
          return;
        }
        commit({
          status: "error",
          session,
          user: session.user,
          profile: null,
          error: safeErrorMessage(error),
        });
      }
    },
    [commit],
  );

  /**
   * Applies a session from `getSession()` or an auth event.
   *
   * A new user id (including null) starts a new generation, clears the query
   * cache and drops the previous profile before anything new is fetched.
   * Repeats for the same user while loading/authenticated only refresh the
   * session object, so token refreshes do not refetch the profile.
   */
  const applySession = useCallback(
    (session: Session | null) => {
      const nextUserId = session?.user.id ?? null;
      const isNewUser = nextUserId !== userIdRef.current;

      if (isNewUser) {
        generationRef.current += 1;
        userIdRef.current = nextUserId;
        queryClient.clear();
        commit({
          status: session ? "loading" : "unauthenticated",
          session,
          user: session?.user ?? null,
          profile: null,
          error: null,
        });

        if (!session) {
          return;
        }
      } else if (!session) {
        // Idempotent signed-out result: only commit the first time (or after an
        // error), so repeated null events do not churn state or clear a cache
        // unnecessarily. The initial null session is resolved here because the
        // previous user id is also null and no new-user branch runs.
        if (statusRef.current !== "unauthenticated") {
          generationRef.current += 1;
          queryClient.clear();
          commit({
            status: "unauthenticated",
            session: null,
            user: null,
            profile: null,
            error: null,
          });
        }
        return;
      } else if (statusRef.current === "authenticated" || statusRef.current === "loading") {
        // Same user, already loaded or loading: keep the profile, refresh the
        // session tokens only.
        commit({
          status: statusRef.current,
          session,
          user: session.user,
          profile: profileRef.current,
          error: null,
        });
        return;
      }

      const generation = generationRef.current;
      if (statusRef.current !== "loading") {
        commit({
          status: "loading",
          session,
          user: session.user,
          profile: null,
          error: null,
        });
      }
      void loadProfile(session, generation);
    },
    [commit, loadProfile],
  );

  useEffect(() => {
    // Reset per-mount guards so a StrictMode remount (or any remount) starts a
    // clean generation and reloads rather than reusing invalidated state.
    generationRef.current += 1;
    mountedRef.current = true;
    userIdRef.current = null;
    statusRef.current = "loading";
    profileRef.current = null;
    eventAppliedRef.current = false;

    let active = true;

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!active) {
        return;
      }
      eventAppliedRef.current = true;
      applySession(session);
    });

    void supabase.auth
      .getSession()
      .then(({ data, error }) => {
        if (!active || eventAppliedRef.current) {
          return;
        }
        if (error) {
          commit({
            status: "error",
            session: null,
            user: null,
            profile: null,
            error: SESSION_ERROR_MESSAGE,
          });
          return;
        }
        applySession(data.session);
      })
      .catch(() => {
        if (!active) {
          return;
        }
        commit({
          status: "error",
          session: null,
          user: null,
          profile: null,
          error: SESSION_ERROR_MESSAGE,
        });
      });

    return () => {
      active = false;
      mountedRef.current = false;
      generationRef.current += 1;
      subscription.unsubscribe();
    };
  }, [applySession, commit]);

  const signIn = useCallback(async (email: string, password: string) => {
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    // State follows `onAuthStateChange`, not this call, so a failed sign-in
    // never changes the session the provider reports.
    return error;
  }, []);

  const signUp = useCallback(async (email: string, password: string): Promise<SignUpResult> => {
    const { data, error } = await supabase.auth.signUp({ email, password });
    // When confirmation is required Supabase returns a user but no session; a
    // SIGNED_IN event follows only if the account is usable immediately.
    return { error, requiresEmailConfirmation: !error && data.session === null };
  }, []);

  const applyProfile = useCallback(
    (profile: Profile) => {
      const session = sessionRef.current;
      // Ignore an update that does not describe the current, fully loaded user.
      if (!session || statusRef.current !== "authenticated" || profile.id !== session.user.id) {
        return;
      }
      commit({
        status: "authenticated",
        session,
        user: session.user,
        profile,
        error: null,
      });
    },
    [commit],
  );

  const signOut = useCallback(async () => {
    const { error } = await supabase.auth.signOut();

    if (!error) {
      // Clear immediately, don't wait for SIGNED_OUT: no stale profile or
      // cached query may survive a successful sign-out.
      generationRef.current += 1;
      userIdRef.current = null;
      queryClient.clear();
      commit({
        status: "unauthenticated",
        session: null,
        user: null,
        profile: null,
        error: null,
      });
    }

    return error;
  }, [commit]);

  const value = useMemo<AuthContextValue>(
    () => ({
      status: state.status,
      session: state.session,
      user: state.user,
      profile: state.profile,
      error: state.error,
      signIn,
      signUp,
      signOut,
      applyProfile,
    }),
    [state, signIn, signUp, signOut, applyProfile],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);

  if (context === undefined) {
    throw new Error("useAuth must be used within an AuthProvider.");
  }

  return context;
}
