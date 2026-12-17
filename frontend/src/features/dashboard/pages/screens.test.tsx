// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { OverviewPage } from "./OverviewPage";
import { RemediationPage } from "./RemediationPage";
import { RepositoriesPage } from "./RepositoriesPage";
import { ScansPage } from "./ScansPage";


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
    },
    error: null,
    selectOrganisation: vi.fn(),
    createOrganisation: vi.fn(),
    deleteOrganisation: vi.fn(),
    refresh: vi.fn(),
  }),
}));

vi.mock("../../../lib/queries/audit", () => ({
  listAuditLogs: vi.fn().mockResolvedValue([]),
}));

vi.mock("../../../lib/queries/dashboard", () => ({
  DASHBOARD_WINDOW: 1000,
  listScans: vi.fn().mockResolvedValue([]),
  findingSeverityTotals: vi.fn().mockResolvedValue({
    critical: 0, high: 0, medium: 0, low: 0, unknown: 0, open: 0, windowSize: 0,
  }),
}));

vi.mock("../../../lib/queries/projects", () => ({
  listProjects: vi.fn().mockResolvedValue([]),
  listRepositories: vi.fn().mockResolvedValue([]),
  createProject: vi.fn(),
  archiveProject: vi.fn(),
}));

afterEach(() => {
  cleanup();
});

function renderPage(element: React.ReactElement) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>{element}</MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("security overview", () => {
  it("summarises the preview posture with charts and disclosure", () => {
    renderPage(<OverviewPage />);

    expect(screen.getByRole("heading", { name: "Posture at a glance" })).toBeTruthy();
    expect(screen.getAllByText("Preview data").length).toBeGreaterThan(0);
    expect(screen.getByRole("img", { name: /Findings trend over 14 days/ })).toBeTruthy();
    expect(screen.getByRole("img", { name: /Open findings: 3 critical, 3 high/ })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Open findings" })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Review critical/ }).getAttribute("href")).toBe(
      "/findings?severity=critical",
    );
  });

  it("renders every repository and event in the summary panels", () => {
    renderPage(<OverviewPage />);

    expect(screen.getByRole("link", { name: "example-api" }).getAttribute("href")).toBe(
      "/findings?repo=example-api",
    );
    expect(screen.getByText("Pull request blocked by policy")).toBeTruthy();
    expect(screen.getByText(/1 of 6 tasks resolved/)).toBeTruthy();
  });
});

describe("repositories", () => {
  it("shows example repositories with branch and scan state", () => {
    renderPage(<RepositoriesPage />);

    expect(screen.getByRole("heading", { name: "example-api" })).toBeTruthy();
    expect(screen.getAllByText("GitHub · connected").length).toBe(4);
    expect(
      screen.getAllByRole("link", { name: /View findings/ })[0]?.getAttribute("href"),
    ).toBe("/findings?repo=example-api");
    const managementButtons = screen.getAllByRole("button", { name: "Scan now" });
    expect(managementButtons[0]?.hasAttribute("disabled")).toBe(true);
  });

  it("switches to the honest empty state and back", () => {
    renderPage(<RepositoriesPage />);

    fireEvent.click(screen.getByRole("button", { name: "Not connected" }));

    expect(screen.getByRole("heading", { name: "No repositories connected" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Connect GitHub" })).toHaveProperty(
      "disabled",
      true,
    );
    expect(screen.getByText(/Empty by design/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Show example repositories" }));
    expect(screen.getByRole("heading", { name: "example-api" })).toBeTruthy();
  });
});

describe("scan history", () => {
  it("selects the newest run by default and compares it with the previous one", () => {
    renderPage(<ScansPage />);

    expect(screen.getByRole("region", { name: "Scan runs" })).toBeTruthy();
    const detail = screen.getByRole("region", { name: /Scan SC-2041/ });
    expect(within(detail).getByText(/9f2c1ab/)).toBeTruthy();
    expect(within(detail).getByText("was 12")).toBeTruthy();
    expect(within(detail).getByText("Scanner breakdown")).toBeTruthy();
  });

  it("switches the selected run", () => {
    renderPage(<ScansPage />);

    const list = screen.getByRole("region", { name: "Scan runs" });
    const buttons = within(list).getAllByRole("button");
    fireEvent.click(buttons[1]!);

    const detail = screen.getByRole("region", { name: /Scan SC-2040/ });
    expect(within(detail).getByText(/4de88c7/)).toBeTruthy();
    expect(within(detail).getByText(/was 9/)).toBeTruthy();
  });

  it("toggles the comparison and handles the earliest run", () => {
    renderPage(<ScansPage />);

    const list = screen.getByRole("region", { name: "Scan runs" });
    const buttons = within(list).getAllByRole("button");
    fireEvent.click(buttons[buttons.length - 1]!);

    expect(screen.getByText(/earliest run in the preview window/)).toBeTruthy();

    const toggle = screen.getByRole("switch", { name: "Compare" });
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(screen.getByText("Comparison hidden.")).toBeTruthy();
  });
});

describe("remediation", () => {
  it("shows progress, ownership and the expanded recommendation", () => {
    renderPage(<RemediationPage />);

    expect(screen.getByText("17%")).toBeTruthy();
    expect(screen.getByText("1 of 6 resolved")).toBeTruthy();
    expect(screen.getByText("Platform team")).toBeTruthy();
    expect(screen.getByText(/Revoke the exposed token/)).toBeTruthy();
  });

  it("filters by status and expands a task", () => {
    renderPage(<RemediationPage />);

    fireEvent.click(screen.getByRole("button", { name: /^Blocked/ }));

    expect(screen.queryByText(/Rotate and move the deploy token/)).toBeNull();
    expect(screen.getByText(/Remove the public list grant/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Show recommendation" }));
    expect(screen.getByText(/Blocked on the account-level public access baseline/)).toBeTruthy();
  });
});
