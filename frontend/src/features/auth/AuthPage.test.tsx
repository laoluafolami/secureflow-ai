// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ThemeProvider } from "../../app/ThemeProvider";
import { AuthPage } from "./AuthPage";

vi.mock("./AuthProvider", () => ({
  useAuth: () => ({
    status: "unauthenticated",
    session: null,
    user: null,
    profile: null,
    error: null,
    signIn: vi.fn(),
    signUp: vi.fn(),
    signOut: vi.fn(),
    applyProfile: vi.fn(),
  }),
}));

function renderAt(path: string) {
  return render(
    <ThemeProvider>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/sign-in" element={<AuthPage mode="sign-in" />} />
          <Route path="/sign-up" element={<AuthPage mode="sign-up" />} />
        </Routes>
      </MemoryRouter>
    </ThemeProvider>,
  );
}

beforeEach(() => {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("auth page", () => {
  it("renders the sign-in composition with the brand story", () => {
    renderAt("/sign-in");

    expect(screen.getByRole("heading", { name: "Welcome back." })).toBeTruthy();
    expect(screen.getByLabelText("Email address")).toBeTruthy();
    expect(
      screen.getByRole("heading", { name: /Security that travels/ }),
    ).toBeTruthy();
    expect(screen.getByRole("switch", { name: "Dark theme" })).toBeTruthy();
  });

  it("navigates to registration and swaps the form", () => {
    renderAt("/sign-in");

    const modeNav = screen.getByRole("navigation", { name: "Authentication mode" });
    fireEvent.click(within(modeNav).getByRole("link", { name: "Create account" }));

    expect(screen.getByRole("heading", { name: "Start with a clean baseline." })).toBeTruthy();
    expect(screen.getByLabelText("Work email")).toBeTruthy();
    expect(screen.queryByLabelText("Email address")).toBeNull();
    // The route change remounts the card, so the nav must be queried afresh.
    expect(
      screen
        .getByRole("navigation", { name: "Authentication mode" })
        .getAttribute("data-active"),
    ).toBe("sign-up");
  });

  it("navigates back to sign-in", () => {
    renderAt("/sign-up");

    const modeNav = screen.getByRole("navigation", { name: "Authentication mode" });
    fireEvent.click(within(modeNav).getByRole("link", { name: "Sign in" }));

    expect(screen.getByRole("heading", { name: "Welcome back." })).toBeTruthy();
    expect(
      screen
        .getByRole("navigation", { name: "Authentication mode" })
        .getAttribute("data-active"),
    ).toBe("sign-in");
  });

  it("marks the active mode as the current page", () => {
    renderAt("/sign-up");

    const modeNav = screen.getByRole("navigation", { name: "Authentication mode" });
    expect(
      within(modeNav).getByRole("link", { name: "Create account" }).getAttribute("aria-current"),
    ).toBe("page");
  });
});
