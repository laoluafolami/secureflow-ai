// @vitest-environment jsdom
import type { Session } from "@supabase/supabase-js";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { queryClient } from "../../app/queryClient";
import { AuthProvider, useAuth } from "./AuthProvider";

const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";

const ALICE = { id: USER_A, display_name: "Alice", avatar_url: null };
const BOB = { id: USER_B, display_name: "Bob", avatar_url: null };

const fake = vi.hoisted(() => {
  type Listener = (event: string, session: unknown) => void;

  class FakeProfileQueryError extends Error {
    readonly code: string;

    constructor(code: string, message: string) {
      super(message);
      this.name = "ProfileQueryError";
      this.code = code;
    }
  }

  const listeners: Listener[] = [];
  const subscriptions: Array<{ unsubscribe: ReturnType<typeof vi.fn> }> = [];

  return {
    listeners,
    subscriptions,
    ProfileQueryError: FakeProfileQueryError,
    getSession: vi.fn(),
    signInWithPassword: vi.fn(),
    signUp: vi.fn(),
    signOut: vi.fn(),
    ensureProfile: vi.fn(),
    onAuthStateChange: vi.fn((listener: Listener) => {
      listeners.push(listener);
      const subscription = { unsubscribe: vi.fn() };
      subscriptions.push(subscription);
      return { data: { subscription } };
    }),
    emit(event: string, session: unknown) {
      for (const listener of [...listeners]) {
        listener(event, session);
      }
    },
  };
});

vi.mock("../../lib/supabaseClient", () => ({
  supabase: {
    auth: {
      getSession: fake.getSession,
      onAuthStateChange: fake.onAuthStateChange,
      signInWithPassword: fake.signInWithPassword,
      signUp: fake.signUp,
      signOut: fake.signOut,
    },
  },
}));

vi.mock("../../lib/queries/profiles", () => ({
  ensureProfile: fake.ensureProfile,
  ProfileQueryError: fake.ProfileQueryError,
}));

function sessionFor(id: string): Session {
  return { user: { id } } as unknown as Session;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const wrapper = ({ children }: { children: ReactNode }) => (
  <AuthProvider>{children}</AuthProvider>
);

function renderAuth() {
  return renderHook(() => useAuth(), { wrapper });
}

beforeEach(() => {
  vi.clearAllMocks();
  fake.listeners.length = 0;
  fake.subscriptions.length = 0;
  queryClient.clear();

  fake.getSession.mockResolvedValue({ data: { session: null }, error: null });
  fake.ensureProfile.mockResolvedValue(ALICE);
  fake.signInWithPassword.mockResolvedValue({
    data: { user: null, session: null },
    error: null,
  });
  fake.signUp.mockResolvedValue({
    data: { user: null, session: null },
    error: null,
  });
  fake.signOut.mockResolvedValue({ error: null });
});

afterEach(() => {
  cleanup();
  queryClient.clear();
});

describe("initial session resolution", () => {
  it("restores an authenticated session and provisions the profile", async () => {
    fake.getSession.mockResolvedValue({
      data: { session: sessionFor(USER_A) },
      error: null,
    });

    const { result } = renderAuth();

    expect(result.current.status).toBe("loading");

    await waitFor(() => expect(result.current.status).toBe("authenticated"));
    expect(result.current.user?.id).toBe(USER_A);
    expect(result.current.profile).toEqual(ALICE);
    expect(result.current.error).toBeNull();
    expect(fake.ensureProfile).toHaveBeenCalledTimes(1);
  });

  it("settles as unauthenticated when there is no session", async () => {
    const { result } = renderAuth();

    await waitFor(() => expect(result.current.status).toBe("unauthenticated"));
    expect(result.current.session).toBeNull();
    expect(result.current.profile).toBeNull();
    expect(fake.ensureProfile).not.toHaveBeenCalled();
  });

  it("surfaces a getSession failure as an error state", async () => {
    fake.getSession.mockResolvedValue({
      data: { session: null },
      error: { message: "Failed to fetch" },
    });

    const { result } = renderAuth();

    await waitFor(() => expect(result.current.status).toBe("error"));
    expect(result.current.error).toBe("Your session could not be loaded. Sign in again.");
    expect(result.current.error).not.toContain("Failed to fetch");
  });
});

describe("auth state changes", () => {
  it("loads the profile after a sign-in event", async () => {
    const { result } = renderAuth();
    await waitFor(() => expect(result.current.status).toBe("unauthenticated"));

    act(() => fake.emit("SIGNED_IN", sessionFor(USER_A)));

    await waitFor(() => expect(result.current.status).toBe("authenticated"));
    expect(result.current.profile).toEqual(ALICE);
    expect(fake.ensureProfile).toHaveBeenCalledTimes(1);
  });

  it("does not refetch the profile on a same-user token refresh", async () => {
    const { result } = renderAuth();
    await waitFor(() => expect(result.current.status).toBe("unauthenticated"));

    act(() => fake.emit("SIGNED_IN", sessionFor(USER_A)));
    await waitFor(() => expect(result.current.status).toBe("authenticated"));

    act(() => fake.emit("TOKEN_REFRESHED", sessionFor(USER_A)));

    await waitFor(() => expect(result.current.session?.user.id).toBe(USER_A));
    expect(fake.ensureProfile).toHaveBeenCalledTimes(1);
    expect(result.current.profile).toEqual(ALICE);
  });

  it("clears the session, profile and query cache on SIGNED_OUT", async () => {
    const { result } = renderAuth();
    await waitFor(() => expect(result.current.status).toBe("unauthenticated"));

    act(() => fake.emit("SIGNED_IN", sessionFor(USER_A)));
    await waitFor(() => expect(result.current.status).toBe("authenticated"));

    queryClient.setQueryData(["profiles", USER_A], ALICE);
    expect(queryClient.getQueryData(["profiles", USER_A])).toEqual(ALICE);

    act(() => fake.emit("SIGNED_OUT", null));

    await waitFor(() => expect(result.current.status).toBe("unauthenticated"));
    expect(result.current.session).toBeNull();
    expect(result.current.user).toBeNull();
    expect(result.current.profile).toBeNull();
    expect(queryClient.getQueryData(["profiles", USER_A])).toBeUndefined();
  });

  it("drops the previous user's profile and cache when the user changes", async () => {
    fake.getSession.mockResolvedValue({
      data: { session: sessionFor(USER_A) },
      error: null,
    });
    const { result } = renderAuth();
    await waitFor(() => expect(result.current.status).toBe("authenticated"));

    queryClient.setQueryData(["profiles", USER_A], ALICE);

    const second = deferred<typeof BOB>();
    fake.ensureProfile.mockReturnValueOnce(second.promise);

    act(() => fake.emit("SIGNED_IN", sessionFor(USER_B)));

    // The previous profile must disappear immediately, not after the fetch.
    expect(result.current.profile).toBeNull();
    expect(result.current.status).toBe("loading");
    expect(queryClient.getQueryData(["profiles", USER_A])).toBeUndefined();

    await act(async () => {
      second.resolve(BOB);
      await second.promise;
    });

    await waitFor(() => expect(result.current.status).toBe("authenticated"));
    expect(result.current.profile).toEqual(BOB);
    expect(result.current.user?.id).toBe(USER_B);
  });
});

describe("stale initial resolution", () => {
  it("ignores a slow getSession result that arrives after a newer auth event", async () => {
    const initial = deferred<{ data: { session: Session | null }; error: null }>();
    fake.getSession.mockReturnValueOnce(initial.promise);
    fake.ensureProfile.mockResolvedValue(BOB);

    const { result } = renderAuth();
    expect(result.current.status).toBe("loading");

    act(() => fake.emit("SIGNED_IN", sessionFor(USER_B)));
    await waitFor(() => expect(result.current.status).toBe("authenticated"));
    expect(result.current.user?.id).toBe(USER_B);
    expect(result.current.profile).toEqual(BOB);

    // The initial lookup resolved last and still reports user A.
    await act(async () => {
      initial.resolve({ data: { session: sessionFor(USER_A) }, error: null });
      await initial.promise;
    });

    expect(result.current.user?.id).toBe(USER_B);
    expect(result.current.profile).toEqual(BOB);
    expect(fake.ensureProfile).toHaveBeenCalledTimes(1);
  });
});

describe("profile provisioning", () => {
  it("moves to an error state when profile creation fails", async () => {
    fake.getSession.mockResolvedValue({
      data: { session: sessionFor(USER_A) },
      error: null,
    });
    fake.ensureProfile.mockRejectedValue(
      new fake.ProfileQueryError("query_failed", "Unable to create your profile."),
    );

    const { result } = renderAuth();

    await waitFor(() => expect(result.current.status).toBe("error"));
    expect(result.current.error).toBe("Unable to create your profile.");
    expect(result.current.profile).toBeNull();
  });

  it("clears a revoked session locally and returns to sign-in", async () => {
    fake.getSession.mockResolvedValue({
      data: { session: sessionFor(USER_A) },
      error: null,
    });
    fake.ensureProfile.mockRejectedValue(
      new fake.ProfileQueryError(
        "not_authenticated",
        "Your session could not be verified. Sign in again.",
      ),
    );

    const { result } = renderAuth();

    await waitFor(() => expect(result.current.status).toBe("unauthenticated"));
    expect(fake.signOut).toHaveBeenCalledWith({ scope: "local" });
    expect(result.current.user).toBeNull();
    expect(result.current.error).toBeNull();
  });

  it("ignores a late profile result from a previous user", async () => {
    const first = deferred<typeof ALICE>();
    const second = deferred<typeof BOB>();
    fake.ensureProfile
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    fake.getSession.mockResolvedValue({
      data: { session: sessionFor(USER_A) },
      error: null,
    });

    const { result } = renderAuth();
    await waitFor(() => expect(fake.ensureProfile).toHaveBeenCalledTimes(1));

    act(() => fake.emit("SIGNED_IN", sessionFor(USER_B)));
    await waitFor(() => expect(fake.ensureProfile).toHaveBeenCalledTimes(2));

    await act(async () => {
      second.resolve(BOB);
      await second.promise;
    });
    await waitFor(() => expect(result.current.profile).toEqual(BOB));

    // The stale result resolves last and must not overwrite user B's profile.
    await act(async () => {
      first.resolve(ALICE);
      await first.promise;
    });

    expect(result.current.profile).toEqual(BOB);
    expect(result.current.user?.id).toBe(USER_B);
    expect(result.current.status).toBe("authenticated");
  });
});

describe("sign-in and sign-out", () => {
  it("returns a sign-in error without changing the session state", async () => {
    const { result } = renderAuth();
    await waitFor(() => expect(result.current.status).toBe("unauthenticated"));

    const authError = { message: "Invalid login credentials" };
    fake.signInWithPassword.mockResolvedValue({
      data: { user: null, session: null },
      error: authError,
    });

    let returned: unknown;
    await act(async () => {
      returned = await result.current.signIn("alice@example.test", "wrong-password");
    });

    expect(returned).toBe(authError);
    expect(result.current.status).toBe("unauthenticated");
    expect(result.current.user).toBeNull();
    expect(fake.signInWithPassword).toHaveBeenCalledWith({
      email: "alice@example.test",
      password: "wrong-password",
    });
  });

  it("signs out, clearing the session, profile and query cache", async () => {
    fake.getSession.mockResolvedValue({
      data: { session: sessionFor(USER_A) },
      error: null,
    });
    const { result } = renderAuth();
    await waitFor(() => expect(result.current.status).toBe("authenticated"));

    queryClient.setQueryData(["profiles", USER_A], ALICE);

    let returned: unknown;
    await act(async () => {
      returned = await result.current.signOut();
    });

    expect(returned).toBeNull();
    expect(fake.signOut).toHaveBeenCalledTimes(1);
    expect(result.current.status).toBe("unauthenticated");
    expect(result.current.session).toBeNull();
    expect(result.current.profile).toBeNull();
    expect(queryClient.getQueryData(["profiles", USER_A])).toBeUndefined();
  });

  it("keeps the session when sign-out fails", async () => {
    fake.getSession.mockResolvedValue({
      data: { session: sessionFor(USER_A) },
      error: null,
    });
    const { result } = renderAuth();
    await waitFor(() => expect(result.current.status).toBe("authenticated"));

    const authError = { message: "network error" };
    fake.signOut.mockResolvedValue({ error: authError });

    let returned: unknown;
    await act(async () => {
      returned = await result.current.signOut();
    });

    expect(returned).toBe(authError);
    expect(result.current.status).toBe("authenticated");
    expect(result.current.profile).toEqual(ALICE);
  });
});

describe("sign-up and profile refresh", () => {
  it("returns the Supabase error from a rejected sign-up", async () => {
    const { result } = renderAuth();
    await waitFor(() => expect(result.current.status).toBe("unauthenticated"));

    const authError = { message: "User already registered", code: "user_already_exists" };
    fake.signUp.mockResolvedValue({ data: { user: null, session: null }, error: authError });

    let returned: Awaited<ReturnType<typeof result.current.signUp>> | undefined;
    await act(async () => {
      returned = await result.current.signUp("alice@example.test", "correct-horse");
    });

    expect(returned?.error).toBe(authError);
    expect(returned?.requiresEmailConfirmation).toBe(false);
    expect(fake.signUp).toHaveBeenCalledWith({
      email: "alice@example.test",
      password: "correct-horse",
    });
    expect(result.current.status).toBe("unauthenticated");
  });

  it("reports that email confirmation is required when no session is issued", async () => {
    const { result } = renderAuth();
    await waitFor(() => expect(result.current.status).toBe("unauthenticated"));

    let returned: Awaited<ReturnType<typeof result.current.signUp>> | undefined;
    await act(async () => {
      returned = await result.current.signUp("alice@example.test", "correct-horse");
    });

    expect(returned).toEqual({ error: null, requiresEmailConfirmation: true });
    expect(result.current.status).toBe("unauthenticated");
  });

  it("reports immediate access when sign-up returns a session", async () => {
    const { result } = renderAuth();
    await waitFor(() => expect(result.current.status).toBe("unauthenticated"));

    fake.signUp.mockResolvedValue({
      data: { user: { id: USER_A }, session: sessionFor(USER_A) },
      error: null,
    });

    let returned: Awaited<ReturnType<typeof result.current.signUp>> | undefined;
    await act(async () => {
      returned = await result.current.signUp("alice@example.test", "correct-horse");
    });

    expect(returned).toEqual({ error: null, requiresEmailConfirmation: false });
  });

  it("applies a saved profile only for the signed-in user", async () => {
    fake.getSession.mockResolvedValue({
      data: { session: sessionFor(USER_A) },
      error: null,
    });
    const { result } = renderAuth();
    await waitFor(() => expect(result.current.status).toBe("authenticated"));

    const renamed = { ...ALICE, display_name: "Alice Renamed" };
    act(() => result.current.applyProfile(renamed));
    expect(result.current.profile).toEqual(renamed);

    // A row for another account must be ignored, not displayed.
    act(() => result.current.applyProfile(BOB));
    expect(result.current.profile).toEqual(renamed);
  });
});

describe("lifecycle hygiene", () => {
  it("unsubscribes from auth changes on unmount and ignores late events", async () => {
    const { result, unmount } = renderAuth();
    await waitFor(() => expect(result.current.status).toBe("unauthenticated"));

    expect(fake.subscriptions).toHaveLength(1);
    const subscription = fake.subscriptions[0];
    expect(subscription).toBeDefined();

    unmount();

    expect(subscription?.unsubscribe).toHaveBeenCalledTimes(1);

    // A trailing event after unmount must not throw or resurrect state.
    expect(() => fake.emit("SIGNED_IN", sessionFor(USER_A))).not.toThrow();
    expect(fake.ensureProfile).not.toHaveBeenCalled();
  });
});

describe("useAuth", () => {
  it("throws when used outside an AuthProvider", () => {
    const silence = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => renderHook(() => useAuth())).toThrow(
      "useAuth must be used within an AuthProvider.",
    );
    silence.mockRestore();
  });
});
