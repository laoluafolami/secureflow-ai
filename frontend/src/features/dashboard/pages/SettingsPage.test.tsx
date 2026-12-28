// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ThemeProvider } from "../../../app/ThemeProvider";
import { SettingsPage } from "./SettingsPage";

const auth = vi.hoisted(() => ({
  signOut: vi.fn(),
}));

vi.mock("../../auth/AuthProvider", () => ({
  useAuth: () => ({
    status: "authenticated",
    session: null,
    user: {
      id: "11111111-1111-4111-8111-111111111111",
      email: "ada@example.test",
      created_at: "2026-01-15T10:00:00.000Z",
    },
    profile: { id: "11111111-1111-4111-8111-111111111111", display_name: "Ada Lovelace", avatar_url: null },
    error: null,
    signIn: vi.fn(),
    signUp: vi.fn(),
    signOut: auth.signOut,
    applyProfile: vi.fn(),
  }),
}));

vi.mock("../../../lib/queries/dashboard", () => ({
  DASHBOARD_WINDOW: 1000,
  listScans: vi.fn().mockResolvedValue([]),
  findingSeverityTotals: vi.fn().mockResolvedValue({
    critical: 0, high: 0, medium: 0, low: 0, unknown: 0, open: 0, windowSize: 0,
  }),
}));

vi.mock("../../../lib/queries/audit", () => ({
  listAuditLogs: vi.fn().mockResolvedValue([]),
}));

vi.mock("../../../lib/queries/findings", () => ({
  listFindings: vi.fn().mockResolvedValue([]),
  transitionFinding: vi.fn(),
}));

vi.mock("../../../lib/queries/policies", () => ({
  listPolicies: vi.fn().mockResolvedValue([]),
  listPolicyEvaluations: vi.fn().mockResolvedValue([]),
  publishPolicy: vi.fn(),
  PolicyQueryError: class PolicyQueryError extends Error {},
}));

vi.mock("../../organisations/OrganisationProvider", () => ({
  useOrganisation: () => ({
    status: "ready",
    memberships: [],
    currentOrgId: "10000000-0000-4000-8000-000000000001",
    currentOrganisation: {
      id: "10000000-0000-4000-8000-000000000001",
      name: "Personal workspace",
      slug: "personal-workspace-ab12cd34",
      is_personal: true,
      created_by: "11111111-1111-4111-8111-111111111111",
    },
    currentMembership: {
      org_id: "10000000-0000-4000-8000-000000000001",
      user_id: "11111111-1111-4111-8111-111111111111",
      role: "owner",
      status: "active",
      organisation: {
        id: "10000000-0000-4000-8000-000000000001",
        name: "Personal workspace",
        slug: "personal-workspace-ab12cd34",
        is_personal: true,
        created_by: "11111111-1111-4111-8111-111111111111",
      },
    },
    error: null,
    selectOrganisation: vi.fn(),
    createOrganisation: vi.fn(),
    deleteOrganisation: vi.fn(),
    refresh: vi.fn(),
  }),
}));

vi.mock("../../../lib/queries/organisations", () => ({
  listOrganisationMembers: vi.fn().mockResolvedValue([
    {
      org_id: "10000000-0000-4000-8000-000000000001",
      user_id: "11111111-1111-4111-8111-111111111111",
      role: "owner",
      status: "active",
    },
  ]),
  setMemberRole: vi.fn(),
  setMemberStatus: vi.fn(),
  transferOwnership: vi.fn(),
  inviteOrganisationMember: vi.fn(),
}));

vi.mock("../../../lib/queries/profiles", () => ({
  updateProfile: vi.fn(),
  ProfileQueryError: class extends Error {},
}));

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <MemoryRouter>
          <SettingsPage />
        </MemoryRouter>
      </ThemeProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  window.localStorage.clear();
  delete document.documentElement.dataset.theme;
  auth.signOut.mockReset();
  auth.signOut.mockResolvedValue(null);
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
  document.body.style.overflow = "";
});

describe("settings", () => {
  it("shows real account details from the provider", () => {
    renderPage();

    expect(screen.getAllByText("ada@example.test").length).toBeGreaterThan(0);
    expect(screen.getByText("Ada Lovelace")).toBeTruthy();
    expect(screen.getByText("15 January 2026")).toBeTruthy();
    expect(
      screen.getByText("11111111-1111-4111-8111-111111111111"),
    ).toBeTruthy();
  });

  it("changes and persists the theme preference", async () => {
    renderPage();

    const system = screen.getByRole("button", { name: /System/ });
    expect(system.getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(screen.getByRole("button", { name: /^Dark/ }));

    await waitFor(() => {
      expect(document.documentElement.dataset.theme).toBe("dark");
    });
    expect(window.localStorage.getItem("secureflow-theme")).toBe("dark");
    expect(screen.getByRole("button", { name: /^Dark/ }).getAttribute("aria-pressed")).toBe(
      "true",
    );
  });

  it("returns to the system preference", async () => {
    window.localStorage.setItem("secureflow-theme", "dark");
    renderPage();

    fireEvent.click(screen.getByRole("button", { name: /System/ }));

    await waitFor(() => {
      expect(document.documentElement.dataset.theme).toBe("light");
    });
    expect(window.localStorage.getItem("secureflow-theme")).toBe("system");
  });

  it("signs out through the provider", async () => {
    renderPage();

    fireEvent.click(screen.getByRole("button", { name: /Sign out of this browser/ }));

    await waitFor(() => {
      expect(auth.signOut).toHaveBeenCalledTimes(1);
    });
  });

  it("reports a failed sign-out instead of pretending success", async () => {
    auth.signOut.mockResolvedValue({
      name: "AuthApiError",
      message: "network down",
      status: 500,
    });

    renderPage();
    fireEvent.click(screen.getByRole("button", { name: /Sign out of this browser/ }));

    expect(
      await screen.findByText(
        "We could not sign you out. Check your connection and try again.",
      ),
    ).toBeTruthy();
  });

  it("shows the current organisation team with the signed-in owner", async () => {
    renderPage();

    expect(await screen.findByText(/11111111-1111-4111-8111-111111111111 \(you\)/)).toBeTruthy();
    expect(screen.getByText(/Personal workspace/)).toBeTruthy();
  });

  it("links to the standalone profile page", () => {
    renderPage();

    expect(
      screen.getByRole("link", { name: /Full profile page/ }).getAttribute("href"),
    ).toBe("/profile");
  });
});
