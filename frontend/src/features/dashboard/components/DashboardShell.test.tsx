// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ThemeProvider } from "../../../app/ThemeProvider";
import { DashboardShell } from "./DashboardShell";

vi.mock("../../organisations/OrganisationProvider", () => ({
  useOrganisation: () => ({
    status: "ready",
    memberships: [
      {
        org_id: "10000000-0000-4000-8000-000000000001",
        user_id: "user-1",
        role: "owner",
        status: "active",
        organisation: {
          id: "10000000-0000-4000-8000-000000000001",
          name: "Personal workspace",
          slug: "personal-workspace-ab12cd34",
          is_personal: true,
          created_by: "user-1",
        },
      },
    ],
    currentOrgId: "10000000-0000-4000-8000-000000000001",
    currentOrganisation: {
      id: "10000000-0000-4000-8000-000000000001",
      name: "Personal workspace",
      slug: "personal-workspace-ab12cd34",
      is_personal: true,
      created_by: "user-1",
    },
    currentMembership: null,
    error: null,
    selectOrganisation: vi.fn(),
    createOrganisation: vi.fn(),
    deleteOrganisation: vi.fn(),
    refresh: vi.fn(),
  }),
}));

vi.mock("../../auth/AuthProvider", () => ({
  useAuth: () => ({
    status: "authenticated",
    session: null,
    user: { id: "user-1", email: "ada@example.test" },
    profile: { id: "user-1", display_name: "Ada Lovelace", avatar_url: null },
    error: null,
    signIn: vi.fn(),
    signUp: vi.fn(),
    signOut: vi.fn(),
    applyProfile: vi.fn(),
  }),
}));

function renderShell(path = "/dashboard") {
  return render(
    <ThemeProvider>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route element={<DashboardShell />}>
            <Route path="/dashboard" element={<h1>Overview content</h1>} />
            <Route path="/findings" element={<h1>Findings content</h1>} />
            <Route path="/settings" element={<h1>Settings content</h1>} />
          </Route>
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
  document.body.style.overflow = "";
  window.localStorage.clear();
});

function shellElement() {
  return document.querySelector(".shell") as HTMLElement;
}

function collapseControl() {
  return screen.getByRole("button", { name: /(Collapse|Expand) sidebar/ });
}

describe("dashboard shell", () => {
  it("renders the navigation groups and the signed-in identity", () => {
    renderShell();

    expect(screen.getByRole("navigation", { name: "Primary navigation" })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Overview/ })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Scan history/ })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Remediation/ })).toBeTruthy();
    expect(screen.getAllByText("Ada Lovelace").length).toBeGreaterThan(0);
    expect(screen.getByText("Overview content")).toBeTruthy();
  });

  it("marks the active route and navigates with real links", () => {
    renderShell();

    const overview = screen.getByRole("link", { name: /Overview/ });
    expect(overview.getAttribute("aria-current")).toBe("page");

    fireEvent.click(screen.getByRole("link", { name: /Findings/ }));

    expect(screen.getByRole("heading", { name: "Findings content" })).toBeTruthy();
    expect(
      screen.getByRole("link", { name: /Findings/ }).getAttribute("aria-current"),
    ).toBe("page");
    expect(overview.getAttribute("aria-current")).toBeNull();
  });

  it("opens the mobile drawer, focuses close, and closes on Escape", () => {
    renderShell();
    const menu = screen.getByRole("button", { name: "Open navigation" });

    fireEvent.click(menu);

    expect(menu.getAttribute("aria-expanded")).toBe("true");
    const closers = screen.getAllByRole("button", { name: "Close navigation" });
    const close = closers[closers.length - 1];
    expect(document.activeElement).toBe(close);
    expect(document.body.style.overflow).toBe("hidden");

    fireEvent.keyDown(document, { key: "Escape" });

    expect(menu.getAttribute("aria-expanded")).toBe("false");
    expect(document.body.style.overflow).toBe("");
    expect(document.activeElement).toBe(menu);
  });

  it("closes the drawer when its scrim is clicked", () => {
    renderShell();
    const menu = screen.getByRole("button", { name: "Open navigation" });
    fireEvent.click(menu);

    fireEvent.click(screen.getAllByRole("button", { name: "Close navigation" })[0]!);

    expect(menu.getAttribute("aria-expanded")).toBe("false");
  });

  it("exposes account settings from the header and sidebar", () => {
    renderShell();
    const accountLinks = screen.getAllByRole("link", { name: /Account settings/ });
    expect(accountLinks[0]?.getAttribute("href")).toBe("/settings");
  });

  it("shows navigation labels and section headings while expanded", () => {
    renderShell();

    expect(shellElement().className).not.toContain("shell--collapsed");
    const headings = Array.from(document.querySelectorAll<HTMLElement>(".nav-group__label"));
    expect(headings.map((heading) => heading.textContent?.trim())).toEqual([
      "Monitor",
      "Respond",
      "Workspace",
    ]);
    expect(headings.every((heading) => !heading.hidden)).toBe(true);
    for (const label of ["Overview", "Repositories", "Scan history", "Findings"]) {
      const span = screen
        .getByRole("link", { name: label })
        .querySelector<HTMLElement>(".nav-item__label");
      expect(span?.hidden).toBe(false);
    }
  });

  it("toggles the compact rail control, its name and the stored preference", () => {
    renderShell();

    const expand = collapseControl();
    expect(expand.getAttribute("aria-label")).toBe("Collapse sidebar");
    expect(expand.getAttribute("aria-expanded")).toBe("true");
    expect(expand.querySelector(".sidebar__collapse-icon")).toBeTruthy();
    // Icon-only: the control carries no visible label text.
    expect(expand.textContent?.trim()).toBe("");

    fireEvent.click(expand);

    expect(shellElement().className).toContain("shell--collapsed");
    const collapse = collapseControl();
    expect(collapse.getAttribute("aria-label")).toBe("Expand sidebar");
    expect(collapse.getAttribute("aria-expanded")).toBe("false");
    expect(window.localStorage.getItem("secureflow-sidebar")).toBe("collapsed");

    fireEvent.click(collapse);

    expect(shellElement().className).not.toContain("shell--collapsed");
    expect(window.localStorage.getItem("secureflow-sidebar")).toBe("expanded");
  });

  it("hides labels and section headings completely in the collapsed rail", () => {
    renderShell();
    fireEvent.click(collapseControl());

    const headings = Array.from(document.querySelectorAll<HTMLElement>(".nav-group__label"));
    expect(headings).toHaveLength(3);
    expect(headings.every((heading) => heading.hidden)).toBe(true);
    for (const label of ["Overview", "Repositories", "Scan history", "Findings"]) {
      const span = screen
        .getByRole("link", { name: label })
        .querySelector<HTMLElement>(".nav-item__label");
      expect(span?.hidden).toBe(true);
    }
    expect(document.querySelector(".sidebar__wordmark")?.hasAttribute("hidden")).toBe(true);
    // Icons stay in the rail and the active indicator remains marked.
    expect(screen.getByRole("link", { name: "Overview" }).querySelector("svg")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Overview" }).getAttribute("aria-current")).toBe(
      "page",
    );
  });

  it("keeps navigation working in both states", () => {
    renderShell();
    fireEvent.click(collapseControl());

    fireEvent.click(screen.getByRole("link", { name: "Findings" }));
    expect(screen.getByRole("heading", { name: "Findings content" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Findings" }).getAttribute("aria-current")).toBe(
      "page",
    );

    fireEvent.click(collapseControl());
    fireEvent.click(screen.getByRole("link", { name: "Settings" }));
    expect(screen.getByRole("heading", { name: "Settings content" })).toBeTruthy();
  });

  it("restores the collapsed rail from storage and keeps it across routes", () => {
    window.localStorage.setItem("secureflow-sidebar", "collapsed");
    renderShell();

    expect(shellElement().className).toContain("shell--collapsed");
    expect(collapseControl().getAttribute("aria-label")).toBe("Expand sidebar");

    fireEvent.click(screen.getByRole("link", { name: /Findings/ }));

    expect(screen.getByRole("heading", { name: "Findings content" })).toBeTruthy();
    expect(shellElement().className).toContain("shell--collapsed");
    expect(collapseControl().getAttribute("aria-label")).toBe("Expand sidebar");
  });

  it("shows a rail tooltip on hover and on keyboard focus", () => {
    window.localStorage.setItem("secureflow-sidebar", "collapsed");
    renderShell();

    const repositories = screen.getByRole("link", { name: "Repositories" });
    fireEvent.mouseEnter(repositories);
    expect(document.querySelector(".sidebar-tooltip")?.textContent).toBe("Repositories");

    fireEvent.mouseLeave(repositories);
    expect(document.querySelector(".sidebar-tooltip")).toBeNull();

    fireEvent.focus(repositories);
    expect(document.querySelector(".sidebar-tooltip")?.textContent).toBe("Repositories");
    fireEvent.blur(repositories);
    expect(document.querySelector(".sidebar-tooltip")).toBeNull();
  });

  it("tooltips the collapse control in both states", () => {
    renderShell();

    fireEvent.mouseEnter(collapseControl());
    expect(document.querySelector(".sidebar-tooltip")?.textContent).toBe("Collapse sidebar");

    fireEvent.click(collapseControl());
    fireEvent.focus(collapseControl());
    expect(document.querySelector(".sidebar-tooltip")?.textContent).toBe("Expand sidebar");
  });
});

describe("account menu", () => {
  it("shows the signed-in initials in a labelled circular trigger", () => {
    renderShell();

    const trigger = screen.getByRole("button", { name: "Account menu" });
    expect(trigger.getAttribute("aria-haspopup")).toBe("menu");
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(trigger.textContent).toBe("AL");
  });

  it("opens with keyboard-operable menu items", () => {
    renderShell();

    fireEvent.click(screen.getByRole("button", { name: "Account menu" }));

    const trigger = screen.getByRole("button", { name: "Account menu" });
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    const menu = screen.getByRole("menu");
    expect(within(menu).getAllByRole("menuitem")).toHaveLength(3);
    expect(within(menu).getByRole("menuitem", { name: /Account settings/ })).toBeTruthy();
    expect(within(menu).getByRole("menuitem", { name: /Profile page/ })).toBeTruthy();
    expect(within(menu).getByRole("menuitem", { name: /Sign out/ })).toBeTruthy();
  });

  it("closes on Escape, returns focus, and removes the menu after its exit", async () => {
    renderShell();

    const trigger = screen.getByRole("button", { name: "Account menu" });
    fireEvent.click(trigger);
    fireEvent.keyDown(document, { key: "Escape" });

    await waitFor(() => {
      expect(screen.queryByRole("menu")).toBeNull();
    });
    expect(document.activeElement).toBe(trigger);
  });

  it("closes when the pointer presses outside it", async () => {
    renderShell();

    fireEvent.click(screen.getByRole("button", { name: "Account menu" }));
    expect(screen.getByRole("menu")).toBeTruthy();

    fireEvent.pointerDown(document.body);

    await waitFor(() => {
      expect(screen.queryByRole("menu")).toBeNull();
    });
  });
});
