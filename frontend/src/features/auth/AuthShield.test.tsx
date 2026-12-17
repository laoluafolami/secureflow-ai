// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { AuthShield } from "./AuthShield";

afterEach(cleanup);

describe("AuthShield", () => {
  it("is decorative and hidden from assistive technology", () => {
    const { container } = render(<AuthShield />);

    const root = container.querySelector(".auth-signal");
    expect(root?.getAttribute("aria-hidden")).toBe("true");
    expect(screen.queryByRole("img")).toBeNull();
    expect(container.textContent).toBe("");
  });

  it("renders the shield, circuit traces, nodes and particles", () => {
    const { container } = render(<AuthShield />);

    expect(container.querySelectorAll(".auth-signal__outline")).toHaveLength(1);
    expect(container.querySelectorAll(".auth-signal__plate")).toHaveLength(1);
    expect(container.querySelectorAll(".auth-signal__trace")).toHaveLength(7);
    expect(container.querySelectorAll(".auth-signal__node")).toHaveLength(10);
    expect(container.querySelectorAll(".auth-signal__particles span")).toHaveLength(12);
    expect(container.querySelector(".auth-signal__lock")).toBeTruthy();
    expect(container.querySelectorAll(".auth-signal__glyph")).toHaveLength(3);
  });

  it("uses a full shield outline so the stroke can be drawn", () => {
    const { container } = render(<AuthShield />);

    const outline = container.querySelector(".auth-signal__outline");
    expect(outline?.getAttribute("pathLength")).toBe("1");
    expect(outline?.getAttribute("d")?.startsWith("M180 18")).toBe(true);
  });
});
