// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FindingsPage } from "./FindingsPage";
import { listFindings, transitionFinding } from "../../../lib/queries/findings";
import type { Finding } from "../../../lib/schemas/finding";

const context = vi.hoisted(() => ({ role: "owner" as "owner" | "developer" | "viewer" }));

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
      role: context.role,
      status: "active",
    },
    error: null,
    selectOrganisation: vi.fn(),
    createOrganisation: vi.fn(),
    deleteOrganisation: vi.fn(),
    refresh: vi.fn(),
  }),
}));

vi.mock("../../../lib/queries/ai", () => ({
  askAssistant: vi.fn().mockResolvedValue({ mode: "local", answer: "guidance", finding_id: "x" }),
}));

vi.mock("../../../lib/queries/findings", () => ({
  listFindings: vi.fn(),
  transitionFinding: vi.fn(),
}));

const finding: Finding = {
  id: "20000000-0000-4000-8000-000000000001",
  org_id: "10000000-0000-4000-8000-000000000001",
  project_id: "30000000-0000-4000-8000-000000000001",
  scanner_id: "gitleaks",
  rule_id: "generic-api-key",
  category: "secret",
  severity: "critical",
  raw_severity: "critical",
  confidence: "HIGH",
  title: "Hardcoded deploy token",
  status: "open",
  first_seen_scan_id: "40000000-0000-4000-8000-000000000001",
  last_seen_scan_id: "40000000-0000-4000-8000-000000000001",
  resolved_at: null,
  created_at: "2026-12-13T10:00:00.000Z",
  updated_at: "2026-12-13T10:00:00.000Z",
};

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={["/findings"]}>
        <FindingsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  context.role = "owner";
  vi.mocked(listFindings).mockResolvedValue([finding]);
  vi.mocked(transitionFinding).mockResolvedValue("fixed");
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("findings page", () => {
  it("lists live findings and never shows preview data", async () => {
    renderPage();

    expect(await screen.findByText(/generic-api-key/)).toBeTruthy();
    expect(screen.getByText(/Hardcoded deploy token/)).toBeTruthy();
    expect(screen.queryByText(/Preview data/)).toBeNull();
    expect(screen.queryByText(/Example findings/)).toBeNull();
  });

  it("shows an honest empty state when the organisation has no findings", async () => {
    vi.mocked(listFindings).mockResolvedValue([]);
    renderPage();

    expect(await screen.findByText(/No findings yet/)).toBeTruthy();
  });

  it("transitions a finding through the audited RPC and reloads", async () => {
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "Mark fixed" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm mark fixed" }));

    await waitFor(() => {
      expect(transitionFinding).toHaveBeenCalledWith(finding, "fixed", "");
    });
    await waitFor(() => {
      expect(listFindings).toHaveBeenCalledTimes(2);
    });
  });

  it("requires a reason before accepting a risk", async () => {
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "Accept risk" }));
    const confirm = screen.getByRole("button", { name: "Confirm accept risk" });
    expect(confirm).toHaveProperty("disabled", true);

    fireEvent.change(screen.getByLabelText("Transition reason"), {
      target: { value: "Token rotated, temporary exposure" },
    });
    expect(confirm).toHaveProperty("disabled", false);
  });

  it("keeps viewers read-only", async () => {
    context.role = "viewer";
    renderPage();

    expect(await screen.findByText(/generic-api-key/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Mark fixed" })).toBeNull();
    expect(screen.getByText(/Only organisation developers and above/)).toBeTruthy();
  });
});
