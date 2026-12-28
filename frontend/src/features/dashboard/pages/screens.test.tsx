// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { OverviewPage } from "./OverviewPage";
import { RemediationPage } from "./RemediationPage";
import { RepositoriesPage } from "./RepositoriesPage";
import { ScansPage } from "./ScansPage";
import { listScans, findingSeverityTotals } from "../../../lib/queries/dashboard";
import { listFindings } from "../../../lib/queries/findings";
import { listProjects, listRepositories } from "../../../lib/queries/projects";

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
  listScans: vi.fn(),
  findingSeverityTotals: vi.fn(),
}));

vi.mock("../../../lib/queries/findings", () => ({
  listFindings: vi.fn(),
  transitionFinding: vi.fn(),
}));

vi.mock("../../../lib/queries/projects", () => ({
  listProjects: vi.fn(),
  listRepositories: vi.fn(),
  createProject: vi.fn(),
  archiveProject: vi.fn(),
  startGithubInstall: vi.fn(),
}));

const finding = {
  id: "20000000-0000-4000-8000-000000000001",
  org_id: "10000000-0000-4000-8000-000000000001",
  project_id: "30000000-0000-4000-8000-000000000001",
  scanner_id: "semgrep" as const,
  rule_id: "python.django.security.audit.raw-query",
  category: "sast",
  severity: "high" as const,
  raw_severity: "ERROR",
  confidence: "HIGH",
  title: "Raw SQL query",
  status: "open" as const,
  first_seen_scan_id: "40000000-0000-4000-8000-000000000001",
  last_seen_scan_id: "40000000-0000-4000-8000-000000000001",
  resolved_at: null,
  created_at: "2026-12-13T10:00:00.000Z",
  updated_at: "2026-12-13T10:00:00.000Z",
};

const scan = {
  id: "40000000-0000-4000-8000-000000000001",
  org_id: "10000000-0000-4000-8000-000000000001",
  project_id: "30000000-0000-4000-8000-000000000001",
  repository_id: "50000000-0000-4000-8000-000000000001",
  external_id: "run-1",
  commit_sha: "9f2c1ab",
  ref: "refs/heads/main",
  event: "push",
  is_pr: false,
  status: "complete" as const,
  findings_expected: 2,
  findings_received: 2,
  started_at: "2026-12-13T10:00:00.000Z",
  completed_at: "2026-12-13T10:01:00.000Z",
  created_at: "2026-12-13T10:01:00.000Z",
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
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
  it("shows live counts and recent scans without preview notices", async () => {
    vi.mocked(findingSeverityTotals).mockResolvedValue({
      critical: 1, high: 2, medium: 0, low: 3, unknown: 0, open: 4, windowSize: 6,
    });
    vi.mocked(listScans).mockResolvedValue([scan]);

    renderPage(<OverviewPage />);

    expect(screen.getByRole("heading", { name: "Posture at a glance" })).toBeTruthy();
    expect(await screen.findByText("Live posture")).toBeTruthy();
    expect(screen.getAllByText("4").length).toBeGreaterThan(0);
    expect(await screen.findByText("Recent scans")).toBeTruthy();
    expect(await screen.findByText(/9f2c1ab/)).toBeTruthy();
    expect(screen.getByText(/2\/2 findings/)).toBeTruthy();
    expect(screen.queryByText(/Preview data/)).toBeNull();
  });

  it("explains an empty scan history honestly", async () => {
    vi.mocked(findingSeverityTotals).mockResolvedValue({
      critical: 0, high: 0, medium: 0, low: 0, unknown: 0, open: 0, windowSize: 0,
    });
    vi.mocked(listScans).mockResolvedValue([]);

    renderPage(<OverviewPage />);

    expect(await screen.findByText(/No scans ingested yet/)).toBeTruthy();
  });
});

describe("repositories", () => {
  it("renders live projects and the GitHub connect control", async () => {
    vi.mocked(listProjects).mockResolvedValue([
      {
        id: "30000000-0000-4000-8000-000000000001",
        org_id: "10000000-0000-4000-8000-000000000001",
        name: "payments-api",
        slug: "payments-api",
        archived_at: null,
        created_by: "11111111-1111-4111-8111-111111111111",
        created_at: "2026-12-13T09:00:00.000Z",
      },
    ]);
    vi.mocked(listRepositories).mockResolvedValue([]);

    renderPage(<RepositoriesPage />);

    expect((await screen.findAllByText(/payments-api/)).length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: /Connect GitHub/ })).toHaveProperty("disabled", false);
    expect(screen.queryByText(/Example repositories/)).toBeNull();
  });
});

describe("scan history", () => {
  it("lists ingested scans", async () => {
    vi.mocked(listScans).mockResolvedValue([scan]);

    renderPage(<ScansPage />);

    expect(await screen.findByText(/9f2c1ab/)).toBeTruthy();
    expect(screen.getByText(/2\/2 findings/)).toBeTruthy();
    expect(screen.getByText("complete")).toBeTruthy();
  });

  it("shows the empty state when nothing was ingested", async () => {
    vi.mocked(listScans).mockResolvedValue([]);

    renderPage(<ScansPage />);

    expect(await screen.findByText(/No scans ingested yet/)).toBeTruthy();
  });
});

describe("remediation", () => {
  it("lists only open and reopened findings ordered by severity", async () => {
    vi.mocked(listFindings).mockResolvedValue([
      { ...finding, id: "20000000-0000-4000-8000-000000000002", status: "fixed", severity: "critical" },
      { ...finding, id: "20000000-0000-4000-8000-000000000003", status: "reopened", severity: "low" },
      finding,
    ]);

    renderPage(<RemediationPage />);

    expect(await screen.findByText(/Awaiting fix/)).toBeTruthy();
    expect(screen.getByText("2", { selector: "strong" })).toBeTruthy();
    expect(screen.getAllByText("Raw SQL query", { exact: false }).length).toBeGreaterThan(0);
    expect(screen.getAllByText("Fixed", { exact: false }).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Preview data/)).toBeNull();
  });

  it("says when nothing awaits a fix", async () => {
    vi.mocked(listFindings).mockResolvedValue([
      { ...finding, status: "fixed" },
    ]);

    renderPage(<RemediationPage />);

    expect(await screen.findByText(/Nothing is waiting for a fix/)).toBeTruthy();
  });
});
