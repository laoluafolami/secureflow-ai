// @vitest-environment jsdom
import { useQueryClient } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { App } from "../App";
import { useAuth } from "../features/auth/AuthProvider";
import { AppProviders } from "./providers";
import { queryClient } from "./queryClient";

const fake = vi.hoisted(() => ({
  getSession: vi.fn(),
  onAuthStateChange: vi.fn(() => ({
    data: { subscription: { unsubscribe: vi.fn() } },
  })),
  ensureProfile: vi.fn(),
}));

vi.mock("../lib/supabaseClient", () => ({
  supabase: {
    auth: {
      getSession: fake.getSession,
      onAuthStateChange: fake.onAuthStateChange,
    },
  },
}));

vi.mock("../lib/queries/profiles", () => ({
  ensureProfile: fake.ensureProfile,
  ProfileQueryError: class FakeProfileQueryError extends Error {},
}));

afterEach(() => {
  cleanup();
});

beforeEach(() => {
  queryClient.clear();
  fake.getSession.mockResolvedValue({ data: { session: null }, error: null });
});

function Probe() {
  const { status } = useAuth();
  const client = useQueryClient();
  return (
    <p data-testid="probe">
      {status}:{client === queryClient ? "shared-cache" : "other-cache"}
    </p>
  );
}

describe("AppProviders", () => {
  it("provides the auth context and the shared query cache to its children", async () => {
    render(
      <AppProviders>
        <Probe />
      </AppProviders>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("probe").textContent).toBe("unauthenticated:shared-cache");
    });
  });

  it("mounts the application: an unauthenticated visitor lands on the sign-in route", async () => {
    render(
      <AppProviders>
        <App />
      </AppProviders>,
    );

    expect(screen.getByRole("status")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Welcome back." })).toBeNull();

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Welcome back." })).toBeTruthy();
    });
  });
});
