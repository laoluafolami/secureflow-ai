// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { THEME_STORAGE_KEY, ThemeProvider } from "./ThemeProvider";
import { ThemeToggle } from "../components/ThemeToggle";

function stubMatchMedia(matches: boolean) {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches,
    media: query,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
}

function renderToggle() {
  return render(
    <ThemeProvider>
      <ThemeToggle />
    </ThemeProvider>,
  );
}

beforeEach(() => {
  window.localStorage.clear();
  delete document.documentElement.dataset.theme;
  stubMatchMedia(false);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.localStorage.clear();
  Reflect.deleteProperty(document, "startViewTransition");
});

describe("theme switching", () => {
  it("starts from the system preference when nothing is stored", () => {
    renderToggle();

    const toggle = screen.getByRole("switch", { name: "Dark theme" });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(document.documentElement.dataset.theme).toBe("light");
  });

  it("honours a system dark preference", () => {
    stubMatchMedia(true);
    renderToggle();

    expect(screen.getByRole("switch", { name: "Dark theme" }).getAttribute("aria-checked")).toBe(
      "true",
    );
    expect(document.documentElement.dataset.theme).toBe("dark");
  });

  it("switches theme, updates the document and persists the choice", async () => {
    renderToggle();

    fireEvent.click(screen.getByRole("switch", { name: "Dark theme" }));

    await waitFor(() => {
      expect(document.documentElement.dataset.theme).toBe("dark");
    });
    expect(
      screen.getByRole("switch", { name: "Dark theme" }).getAttribute("aria-checked"),
    ).toBe("true");
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");
  });

  it("restores a stored choice instead of the system preference", () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, "dark");
    renderToggle();

    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(screen.getByRole("switch", { name: "Dark theme" }).getAttribute("aria-checked")).toBe(
      "true",
    );
  });

  it("returns to the light theme on a second activation", async () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, "dark");
    renderToggle();

    fireEvent.click(screen.getByRole("switch", { name: "Dark theme" }));

    await waitFor(() => {
      expect(document.documentElement.dataset.theme).toBe("light");
    });
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("light");
  });

  it("renders both options and a sliding thumb inside one switch", () => {
    const { container } = renderToggle();

    expect(container.querySelector(".theme-toggle__thumb")).toBeTruthy();
    expect(container.querySelectorAll(".theme-toggle__option")).toHaveLength(2);
    expect(container.querySelector(".theme-toggle__option--sun svg")).toBeTruthy();
    expect(container.querySelector(".theme-toggle__option--moon svg")).toBeTruthy();

    // The icons are decorative; the switch name and state carry the meaning.
    const toggle = screen.getByRole("switch", { name: "Dark theme" });
    expect(toggle.querySelector(".theme-toggle__option")?.getAttribute("aria-hidden")).toBe(
      "true",
    );
  });

  it("explains the next action in its tooltip and updates it after switching", async () => {
    renderToggle();

    const toggle = screen.getByRole("switch", { name: "Dark theme" });
    expect(toggle.getAttribute("title")).toBe("Switch to dark theme");

    fireEvent.click(toggle);

    await waitFor(() => {
      expect(
        screen.getByRole("switch", { name: "Dark theme" }).getAttribute("title"),
      ).toBe("Switch to light theme");
    });
  });

  it("cross-fades the theme when the browser supports view transitions", async () => {
    const startViewTransition = vi.fn((callback: () => void) => {
      callback();
      return { finished: Promise.resolve() };
    });
    Object.defineProperty(document, "startViewTransition", {
      configurable: true,
      value: startViewTransition,
    });

    renderToggle();
    fireEvent.click(screen.getByRole("switch", { name: "Dark theme" }));

    expect(startViewTransition).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      expect(document.documentElement.dataset.theme).toBe("dark");
    });
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");
  });

  it("switches immediately without a cross-fade under reduced motion", () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query.includes("prefers-reduced-motion"),
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
    const startViewTransition = vi.fn();
    Object.defineProperty(document, "startViewTransition", {
      configurable: true,
      value: startViewTransition,
    });

    renderToggle();
    fireEvent.click(screen.getByRole("switch", { name: "Dark theme" }));

    expect(startViewTransition).not.toHaveBeenCalled();
    expect(document.documentElement.dataset.theme).toBe("dark");
  });
});
