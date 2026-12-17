// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { FindingsPage } from "./FindingsPage";

// The live findings panel needs an organisation context and queries; this
// suite covers the preview table, so stub both (no org selected).
vi.mock("../../organisations/OrganisationProvider", () => ({
  useOrganisation: () => ({
    status: "ready",
    memberships: [],
    currentOrgId: null,
    currentOrganisation: null,
    currentMembership: null,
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
  listFindings: vi.fn().mockResolvedValue([]),
  transitionFinding: vi.fn(),
}));

function renderPage(path = "/findings") {
  const view = render(
    <MemoryRouter initialEntries={[path]}>
      <FindingsPage />
    </MemoryRouter>,
  );
  return { ...view, rows: () => view.container.querySelectorAll("tbody tr") };
}

afterEach(() => {
  cleanup();
});

describe("findings page", () => {
  it("lists every preview finding and labels the data", () => {
    const { rows } = renderPage();

    expect(rows()).toHaveLength(12);
    expect(screen.getByText(/Example findings/)).toBeTruthy();
    expect(screen.getByRole("status").textContent).toContain("Showing 12 of 12");
  });

  it("seeds the severity filter from the URL", () => {
    const { rows } = renderPage("/findings?severity=critical");

    expect(rows()).toHaveLength(3);
    expect(
      screen.getByRole("button", { name: /Critical/ }).getAttribute("aria-pressed"),
    ).toBe("true");
  });

  it("seeds the search from a repository link", () => {
    const { rows } = renderPage("/findings?repo=example-web");

    expect(rows()).toHaveLength(4);
    expect(screen.getByRole<HTMLInputElement>("searchbox").value).toBe("example-web");
  });

  it("filters by severity", () => {
    const { rows } = renderPage();

    fireEvent.click(screen.getByRole("button", { name: /^High/ }));
    expect(rows()).toHaveLength(3);

    fireEvent.click(screen.getByRole("button", { name: /^All/ }));
    expect(rows()).toHaveLength(12);
  });

  it("searches across title, repository, rule and file", () => {
    const { rows } = renderPage();
    const search = screen.getByRole("searchbox");

    fireEvent.change(search, { target: { value: "semgrep" } });
    expect(rows()).toHaveLength(4);

    fireEvent.change(search, { target: { value: "example-infra" } });
    expect(rows()).toHaveLength(3);

    fireEvent.change(search, { target: { value: "deploy.yml" } });
    expect(rows()).toHaveLength(1);
  });

  it("shows an honest empty state and clears filters", () => {
    const { rows } = renderPage();

    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "no-such-finding" } });

    expect(rows()).toHaveLength(0);
    expect(screen.getByRole("heading", { name: "No findings match these filters" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(rows()).toHaveLength(12);
  });

  it("opens a finding drawer with remediation guidance and closes on Escape", async () => {
    const { rows } = renderPage();

    const row = rows()[0] as HTMLElement;
    fireEvent.click(
      within(row).getByRole("button", { name: /Hardcoded deploy token/ }),
    );

    const dialog = screen.getByRole("dialog");
    expect(dialog).toBeTruthy();
    expect(within(dialog).getByText("Remediation guidance")).toBeTruthy();
    expect(within(dialog).getByText(/Revoke the exposed token/)).toBeTruthy();
    expect(within(dialog).getByText("CWE-798")).toBeTruthy();
    expect(within(dialog).getByText(/Read-only preview/)).toBeTruthy();

    fireEvent.keyDown(document, { key: "Escape" });

    // The panel plays a short exit animation, so removal is one frame-run later.
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
  });

  it("closes the drawer from its close control", async () => {
    renderPage();

    fireEvent.click(screen.getByRole("button", { name: /Hardcoded deploy token/ }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Close details" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
  });
});
