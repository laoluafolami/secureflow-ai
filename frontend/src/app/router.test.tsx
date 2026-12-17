// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { RouterProvider, createMemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { routes } from "./router";
import type { AuthStatus } from "../features/auth/AuthProvider";

const auth = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  // A new object per change: `useSyncExternalStore` compares snapshots by
  // identity, so mutating one object in place would never trigger a render.
  let state = { status: "loading" as AuthStatus, error: null as string | null };
  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot() {
      return state;
    },
    set(status: AuthStatus, error: string | null = null) {
      state = { status, error };
      listeners.forEach((listener) => listener());
    },
  };
});

// The mock is reactive so a test can move the session from authenticated to
// signed-out while a protected page is mounted, as a real sign-out does.
vi.mock("../features/auth/AuthProvider", async () => {
  const { useSyncExternalStore } = await import("react");
  return {
    useAuth: () => {
      const snapshot = useSyncExternalStore(auth.subscribe, auth.getSnapshot, auth.getSnapshot);
      return { status: snapshot.status, error: snapshot.error };
    },
  };
});

// The shell is replaced with an Outlet so these tests cover routing, guards and
// nesting only. Shell behaviour has its own suite.
vi.mock("../features/dashboard/components/DashboardShell", async () => {
  const { Outlet } = await import("react-router-dom");
  return {
    DashboardShell: () => (
      <>
        <span data-testid="shell">shell</span>
        <Outlet />
      </>
    ),
  };
});

vi.mock("../features/dashboard/pages/OverviewPage", () => ({
  OverviewPage: () => <h1>Security overview</h1>,
}));
vi.mock("../features/dashboard/pages/RepositoriesPage", () => ({
  RepositoriesPage: () => <h1>Repositories page</h1>,
}));
vi.mock("../features/dashboard/pages/FindingsPage", () => ({
  FindingsPage: () => <h1>Findings page</h1>,
}));
vi.mock("../features/dashboard/pages/ScansPage", () => ({
  ScansPage: () => <h1>Scans page</h1>,
}));
vi.mock("../features/dashboard/pages/RemediationPage", () => ({
  RemediationPage: () => <h1>Remediation page</h1>,
}));
vi.mock("../features/dashboard/pages/SettingsPage", () => ({
  SettingsPage: () => <h1>Settings page</h1>,
}));

vi.mock("../routes/SignInPage", () => ({
  SignInPage: () => <h1>Sign in</h1>,
}));
vi.mock("../routes/SignUpPage", () => ({
  SignUpPage: () => <h1>Create account</h1>,
}));
vi.mock("../routes/ProfilePage", () => ({
  ProfilePage: () => <h1>Your profile</h1>,
}));

afterEach(() => {
  cleanup();
});

function setAuth(status: AuthStatus, error: string | null = null) {
  auth.set(status, error);
}

function renderAt(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(<RouterProvider router={router} />);
  return router;
}

describe("protected routes", () => {
  it("lands an authenticated user on the dashboard", async () => {
    setAuth("authenticated");
    const router = renderAt("/dashboard");

    // The screen is a lazily imported chunk, so await the committed render.
    expect(await screen.findByTestId("shell")).toBeTruthy();
    expect(
      await screen.findByRole("heading", { name: "Security overview" }),
    ).toBeTruthy();
    expect(router.state.location.pathname).toBe("/dashboard");
  });

  it("guards every dashboard route", async () => {
    setAuth("unauthenticated");
    const router = renderAt("/findings");

    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/sign-in");
    });
    expect(router.state.location.search).toBe("?redirect=%2Ffindings");
    expect(screen.getByRole("heading", { name: "Sign in" })).toBeTruthy();
  });

  it("blocks an unauthenticated user from the dashboard", async () => {
    setAuth("unauthenticated");
    const router = renderAt("/dashboard");

    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/sign-in");
    });
    expect(router.state.location.search).toBe("?redirect=%2Fdashboard");
    expect(screen.getByRole("heading", { name: "Sign in" })).toBeTruthy();
  });

  it("sends a signing-out user to the bare sign-in route, not back to the page they left", async () => {
    setAuth("authenticated");
    const router = renderAt("/dashboard");

    expect(
      await screen.findByRole("heading", { name: "Security overview" }),
    ).toBeTruthy();

    act(() => {
      auth.set("unauthenticated");
    });

    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/sign-in");
    });
    // No `?redirect=` hint: the next normal sign-in must use the default
    // destination instead of returning to the page being signed out of.
    expect(router.state.location.search).toBe("");
  });

  it("keeps the standalone profile page protected", async () => {
    setAuth("authenticated");
    const router = renderAt("/profile");

    expect(
      await screen.findByRole("heading", { name: "Your profile" }),
    ).toBeTruthy();
    expect(screen.queryByTestId("shell")).toBeNull();
    expect(router.state.location.pathname).toBe("/profile");
  });

  it("redirects an unauthenticated user to sign-in and preserves the attempted path", async () => {
    setAuth("unauthenticated");
    const router = renderAt("/profile");

    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/sign-in");
    });
    expect(router.state.location.search).toBe("?redirect=%2Fprofile");
  });

  it("waits for the initial session instead of redirecting (no flash)", async () => {
    setAuth("loading");
    const router = renderAt("/dashboard");

    expect(screen.getByRole("status")).toBeTruthy();
    expect(router.state.location.pathname).toBe("/dashboard");
  });

  it("shows the error state rather than redirecting when the session fails", () => {
    setAuth("error", "Your session could not be loaded. Sign in again.");
    const router = renderAt("/dashboard");

    expect(screen.getByRole("alert")).toBeTruthy();
    expect(
      screen.getByText("Your session could not be loaded. Sign in again."),
    ).toBeTruthy();
    expect(router.state.location.pathname).toBe("/dashboard");
  });

  it("opens an unknown route as not found instead of redirecting", () => {
    setAuth("unauthenticated");
    const router = renderAt("/not-a-real-page");

    expect(screen.getByRole("heading", { name: "Page not found" })).toBeTruthy();
    expect(router.state.location.pathname).toBe("/not-a-real-page");
  });
});

describe("authentication routes", () => {
  it("renders sign-in for an unauthenticated user", () => {
    setAuth("unauthenticated");
    const router = renderAt("/sign-in");

    expect(screen.getByRole("heading", { name: "Sign in" })).toBeTruthy();
    expect(router.state.location.pathname).toBe("/sign-in");
  });

  it("renders registration for an unauthenticated user", () => {
    setAuth("unauthenticated");
    const router = renderAt("/sign-up");

    expect(screen.getByRole("heading", { name: "Create account" })).toBeTruthy();
    expect(router.state.location.pathname).toBe("/sign-up");
  });

  it("sends an authenticated user away from sign-in to the dashboard", async () => {
    setAuth("authenticated");
    const router = renderAt("/sign-in");

    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/dashboard");
    });
    expect(screen.getByRole("heading", { name: "Security overview" })).toBeTruthy();
  });

  it("sends an authenticated user away from registration", async () => {
    setAuth("authenticated");
    const router = renderAt("/sign-up");

    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/dashboard");
    });
  });

  it("returns an authenticated user to the path they originally attempted", async () => {
    setAuth("authenticated");
    const router = renderAt("/sign-in?redirect=%2Ffindings");

    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/findings");
    });
    expect(await screen.findByRole("heading", { name: "Findings page" })).toBeTruthy();
  });

  it.each([
    "https%3A%2F%2Fevil.example%2Fsteal",
    "%2F%2Fevil.example",
    "%2F%5Cevil.example",
  ])("ignores an unsafe redirect target (%s)", async (target) => {
    setAuth("authenticated");
    const router = renderAt(`/sign-in?redirect=${target}`);

    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/dashboard");
    });
    expect(router.state.location.search).toBe("");
  });

  it("shows the error state on sign-in when auth resolution failed", () => {
    setAuth("error", "Your session could not be loaded. Sign in again.");
    renderAt("/sign-in");

    expect(screen.getByRole("alert")).toBeTruthy();
  });
});

describe("root route", () => {
  it("sends an authenticated user from / to the dashboard", async () => {
    setAuth("authenticated");
    const router = renderAt("/");

    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/dashboard");
    });
  });

  it("sends an unauthenticated user from / through the guard to sign-in", async () => {
    setAuth("unauthenticated");
    const router = renderAt("/");

    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/sign-in");
    });
    expect(router.state.location.search).toBe("?redirect=%2Fdashboard");
  });
});
