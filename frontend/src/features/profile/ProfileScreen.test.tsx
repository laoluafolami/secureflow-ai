// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ThemeProvider } from "../../app/ThemeProvider";
import { ProfileScreen } from "./ProfileScreen";

const USER_ID = "11111111-1111-4111-8111-111111111111";

const auth = vi.hoisted(() => ({
  user: {
    id: "11111111-1111-4111-8111-111111111111",
    email: "alice@example.test",
    created_at: "2026-01-15T10:00:00.000Z",
  },
  profile: {
    id: "11111111-1111-4111-8111-111111111111",
    display_name: "Alice",
    avatar_url: null as string | null,
  },
  signOut: vi.fn(),
  applyProfile: vi.fn(),
}));

const queries = vi.hoisted(() => {
  class FakeProfileQueryError extends Error {
    readonly code: string;

    constructor(code: string, message: string) {
      super(message);
      this.name = "ProfileQueryError";
      this.code = code;
    }
  }

  return { updateProfile: vi.fn(), FakeProfileQueryError };
});

vi.mock("../auth/AuthProvider", () => ({
  useAuth: () => ({
    status: "authenticated",
    session: null,
    user: auth.user,
    profile: auth.profile,
    error: null,
    signIn: vi.fn(),
    signUp: vi.fn(),
    signOut: auth.signOut,
    applyProfile: auth.applyProfile,
  }),
}));

vi.mock("../../lib/queries/profiles", () => ({
  updateProfile: queries.updateProfile,
  ProfileQueryError: queries.FakeProfileQueryError,
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function renderScreen() {
  return render(
    <ThemeProvider>
      <MemoryRouter initialEntries={["/profile"]}>
        <Routes>
          <Route path="/profile" element={<ProfileScreen />} />
          <Route path="/dashboard" element={<h1>Security overview</h1>} />
        </Routes>
      </MemoryRouter>
    </ThemeProvider>,
  );
}

beforeEach(() => {
  auth.signOut.mockReset();
  auth.signOut.mockResolvedValue(null);
  auth.applyProfile.mockReset();
  queries.updateProfile.mockReset();
  queries.updateProfile.mockResolvedValue({
    id: USER_ID,
    display_name: "Alice Renamed",
    avatar_url: null,
  });
});

afterEach(() => {
  cleanup();
});

describe("profile screen", () => {
  it("shows the signed-in identity and profile details", () => {
    renderScreen();

    expect(screen.getByRole("heading", { name: "Your profile" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Alice" })).toBeTruthy();
    expect(screen.getAllByText("alice@example.test").length).toBeGreaterThan(0);
    expect(screen.getByText("15 January 2026")).toBeTruthy();
    expect(screen.getByText(/^11111111…/)).toBeTruthy();
  });

  it("signs out and disables the control while pending", async () => {
    const pending = deferred<null>();
    auth.signOut.mockReturnValueOnce(pending.promise);

    renderScreen();
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));

    await waitFor(() => {
      expect(auth.signOut).toHaveBeenCalledTimes(1);
    });
    const pendingButton = screen.getByRole("button", { name: "Signing out…" });
    expect(pendingButton.hasAttribute("disabled")).toBe(true);

    pending.resolve(null);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Sign out" })).toBeTruthy();
    });
  });

  it("links back to the dashboard from the standalone profile page", async () => {
    renderScreen();

    const back = screen.getByRole("link", { name: /Back to Dashboard/ });
    expect(back.getAttribute("href")).toBe("/dashboard");

    fireEvent.click(back);
    expect(
      await screen.findByRole("heading", { name: "Security overview" }),
    ).toBeTruthy();
  });

  it("keeps the user signed in and explains a failed sign-out", async () => {
    auth.signOut.mockResolvedValue({
      name: "AuthApiError",
      message: "network down",
      status: 500,
    });

    renderScreen();
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));

    await waitFor(() => {
      expect(
        screen.getByText(
          "We could not sign you out. Check your connection and try again.",
        ),
      ).toBeTruthy();
    });
  });

  it("saves an edited profile and reports success", async () => {
    renderScreen();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));

    fireEvent.change(screen.getByLabelText("Display name"), {
      target: { value: "Alice Renamed" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => {
      expect(queries.updateProfile).toHaveBeenCalledWith({
        display_name: "Alice Renamed",
        avatar_url: null,
      });
    });

    const updated = { id: USER_ID, display_name: "Alice Renamed", avatar_url: null };
    expect(auth.applyProfile).toHaveBeenCalledWith(updated);
    expect(await screen.findByText("Profile saved")).toBeTruthy();
    expect(screen.queryByLabelText("Display name")).toBeNull();
  });

  it("rejects an invalid avatar URL before calling the query", () => {
    renderScreen();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));

    fireEvent.change(screen.getByLabelText("Avatar URL"), {
      target: { value: "not-a-url" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    expect(
      screen.getByText("Avatar URL must be an absolute http or https URL."),
    ).toBeTruthy();
    expect(queries.updateProfile).not.toHaveBeenCalled();
  });

  it("rejects a blank display name", () => {
    renderScreen();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));

    fireEvent.change(screen.getByLabelText("Display name"), {
      target: { value: "   " },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    expect(screen.getByText("Display name cannot be blank.")).toBeTruthy();
    expect(queries.updateProfile).not.toHaveBeenCalled();
  });

  it("shows a profile query failure without leaving the form", async () => {
    queries.updateProfile.mockRejectedValue(
      new queries.FakeProfileQueryError("query_failed", "Unable to update your profile."),
    );

    renderScreen();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText("Display name"), {
      target: { value: "Alice Renamed" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => {
      expect(screen.getByText("Unable to update your profile.")).toBeTruthy();
    });
    expect(screen.getByLabelText("Display name")).toBeTruthy();
  });

  it("cancels editing without saving", () => {
    renderScreen();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText("Display name"), {
      target: { value: "Discarded name" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(queries.updateProfile).not.toHaveBeenCalled();
    expect(screen.getByRole("heading", { name: "Alice" })).toBeTruthy();
  });
});
