// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SignInForm } from "./SignInForm";

const auth = vi.hoisted(() => ({
  signIn: vi.fn(),
}));

vi.mock("./AuthProvider", () => ({
  useAuth: () => ({
    status: "unauthenticated",
    session: null,
    user: null,
    profile: null,
    error: null,
    signIn: auth.signIn,
    signUp: vi.fn(),
    signOut: vi.fn(),
    applyProfile: vi.fn(),
  }),
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function renderForm() {
  return render(
    <MemoryRouter>
      <SignInForm />
    </MemoryRouter>,
  );
}

function submit() {
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
}

beforeEach(() => {
  auth.signIn.mockReset();
  auth.signIn.mockResolvedValue(null);
});

afterEach(() => {
  cleanup();
});

describe("sign-in form", () => {
  it("validates required fields before calling the provider", () => {
    renderForm();
    submit();

    expect(screen.getByText("Enter your email address.")).toBeTruthy();
    expect(screen.getByText("Enter your password.")).toBeTruthy();
    expect(auth.signIn).not.toHaveBeenCalled();
  });

  it("rejects a malformed email address", () => {
    renderForm();
    fireEvent.change(screen.getByLabelText("Email address"), {
      target: { value: "not-an-email" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "correct-horse" },
    });
    submit();

    expect(screen.getByText("Enter a valid email address.")).toBeTruthy();
    expect(auth.signIn).not.toHaveBeenCalled();
  });

  it("submits trimmed credentials and shows a pending state", async () => {
    const pending = deferred<null>();
    auth.signIn.mockReturnValueOnce(pending.promise);

    renderForm();
    fireEvent.change(screen.getByLabelText("Email address"), {
      target: { value: "  alice@example.test  " },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "correct-horse" },
    });
    submit();

    await waitFor(() => {
      expect(auth.signIn).toHaveBeenCalledWith("alice@example.test", "correct-horse");
    });

    const button = screen.getByRole("button", { name: "Verifying…" });
    expect(button.hasAttribute("disabled")).toBe(true);
    expect(button.getAttribute("aria-busy")).toBe("true");
    expect(screen.getByLabelText<HTMLInputElement>("Email address").disabled).toBe(true);

    pending.resolve(null);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Sign in" })).toBeTruthy();
    });
  });

  it("shows a safe message for invalid credentials", async () => {
    auth.signIn.mockResolvedValue({
      name: "AuthApiError",
      message: "Invalid login credentials",
      status: 400,
      code: "invalid_credentials",
    });

    renderForm();
    fireEvent.change(screen.getByLabelText("Email address"), {
      target: { value: "alice@example.test" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "wrong-password" },
    });
    submit();

    await waitFor(() => {
      expect(screen.getByText("That email and password do not match an account.")).toBeTruthy();
    });
    expect(screen.queryByText("Invalid login credentials")).toBeNull();
    expect(screen.getByRole("button", { name: "Sign in" }).hasAttribute("disabled")).toBe(false);
  });

  it("falls back to neutral copy for an unmapped error code", async () => {
    auth.signIn.mockResolvedValue({
      name: "AuthApiError",
      message: "internal detail",
      status: 400,
      code: "something_new",
    });

    renderForm();
    fireEvent.change(screen.getByLabelText("Email address"), {
      target: { value: "alice@example.test" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "correct-horse" },
    });
    submit();

    await waitFor(() => {
      expect(screen.getByText("We could not sign you in. Try again.")).toBeTruthy();
    });
    expect(screen.queryByText("internal detail")).toBeNull();
  });

  it("clears a previous form error when the user edits a field", async () => {
    auth.signIn.mockResolvedValue({
      name: "AuthApiError",
      message: "Invalid login credentials",
      status: 400,
      code: "invalid_credentials",
    });

    renderForm();
    fireEvent.change(screen.getByLabelText("Email address"), {
      target: { value: "alice@example.test" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "wrong-password" },
    });
    submit();
    await waitFor(() => {
      expect(screen.getByRole("alert")).toBeTruthy();
    });

    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "another-password" },
    });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("offers the registration route", () => {
    renderForm();
    expect(screen.getByRole("link", { name: "Create an account" })).toBeTruthy();
  });
});
