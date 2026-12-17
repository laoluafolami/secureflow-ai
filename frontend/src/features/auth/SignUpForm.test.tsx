// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SignUpForm } from "./SignUpForm";

const auth = vi.hoisted(() => ({
  signUp: vi.fn(),
}));

vi.mock("./AuthProvider", () => ({
  useAuth: () => ({
    status: "unauthenticated",
    session: null,
    user: null,
    profile: null,
    error: null,
    signIn: vi.fn(),
    signUp: auth.signUp,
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
      <SignUpForm />
    </MemoryRouter>,
  );
}

function fill(email: string, password: string, confirmPassword: string) {
  fireEvent.change(screen.getByLabelText("Work email"), { target: { value: email } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: password } });
  fireEvent.change(screen.getByLabelText("Confirm password"), {
    target: { value: confirmPassword },
  });
}

function submit() {
  fireEvent.click(screen.getByRole("button", { name: "Create account" }));
}

beforeEach(() => {
  auth.signUp.mockReset();
  auth.signUp.mockResolvedValue({ error: null, requiresEmailConfirmation: false });
});

afterEach(() => {
  cleanup();
});

describe("sign-up form", () => {
  it("rejects a weak password and a mismatched confirmation", () => {
    renderForm();
    fill("alice@example.test", "short", "different");
    submit();

    expect(screen.getByText("Use at least 8 characters.")).toBeTruthy();
    expect(screen.getByText("Passwords do not match.")).toBeTruthy();
    expect(auth.signUp).not.toHaveBeenCalled();
  });

  it("submits valid credentials once and shows a pending state", async () => {
    const pending = deferred<{ error: null; requiresEmailConfirmation: boolean }>();
    auth.signUp.mockReturnValueOnce(pending.promise);

    renderForm();
    fill("alice@example.test", "correct-horse", "correct-horse");
    submit();

    await waitFor(() => {
      expect(auth.signUp).toHaveBeenCalledTimes(1);
    });
    expect(auth.signUp).toHaveBeenCalledWith("alice@example.test", "correct-horse");

    const button = screen.getByRole("button", { name: "Creating account…" });
    expect(button.hasAttribute("disabled")).toBe(true);

    pending.resolve({ error: null, requiresEmailConfirmation: false });
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Create account" })).toBeTruthy();
    });
  });

  it("does not claim success when the provider rejects the account", async () => {
    auth.signUp.mockResolvedValue({
      error: {
        name: "AuthApiError",
        message: "User already registered",
        status: 422,
        code: "user_already_exists",
      },
      requiresEmailConfirmation: false,
    });

    renderForm();
    fill("alice@example.test", "correct-horse", "correct-horse");
    submit();

    await waitFor(() => {
      expect(
        screen.getByText("An account with that email already exists. Sign in instead."),
      ).toBeTruthy();
    });
    expect(screen.queryByText("Check your inbox")).toBeNull();
    expect(screen.getByRole("button", { name: "Create account" })).toBeTruthy();
  });

  it("asks the user to confirm their email when no session is issued", async () => {
    auth.signUp.mockResolvedValue({ error: null, requiresEmailConfirmation: true });

    renderForm();
    fill("alice@example.test", "correct-horse", "correct-horse");
    submit();

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Check your inbox" })).toBeTruthy();
    });
    expect(screen.getByText("alice@example.test")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Back to sign in" })).toBeTruthy();
  });

  it("reports an unavailable authentication service", async () => {
    auth.signUp.mockRejectedValue(new TypeError("Failed to fetch"));

    renderForm();
    fill("alice@example.test", "correct-horse", "correct-horse");
    submit();

    await waitFor(() => {
      expect(
        screen.getByText(
          "We could not reach the authentication service. Check your connection and try again.",
        ),
      ).toBeTruthy();
    });
  });

  it("links back to sign-in", () => {
    renderForm();
    expect(screen.getByRole("link", { name: "Sign in" })).toBeTruthy();
  });
});
