import { Link } from "react-router-dom";
import { useState, type FormEvent } from "react";

import { Alert } from "../../components/Alert";
import { Button } from "../../components/Button";
import { Field } from "../../components/Field";
import { IconArrowLeft, IconArrowRight, IconCheck, IconLock } from "../../components/icons";
import { AUTH_PASSWORD_MIN_LENGTH, signUpSchema } from "../../lib/schemas/auth";
import { zodFieldErrors, type FieldErrors } from "../../lib/zodFieldErrors";
import { authErrorMessage } from "./authErrorMessage";
import { useAuth } from "./AuthProvider";

const GENERIC_SIGN_UP_ERROR = "We could not create your account. Try again.";

/**
 * Account registration (plan T6).
 *
 * Local development has email confirmation disabled, so a successful signUp
 * yields a session and the guest-only route redirects into the workspace. When
 * Supabase requires confirmation, no session is invented: the form switches to
 * an explicit "confirm your email" state.
 */
export function SignUpForm() {
  const { signUp } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [awaitingConfirmation, setAwaitingConfirmation] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) {
      return;
    }

    const parsed = signUpSchema.safeParse({ email, password, confirmPassword });
    if (!parsed.success) {
      setFieldErrors(zodFieldErrors(parsed.error.issues));
      setFormError(null);
      return;
    }

    setFieldErrors({});
    setFormError(null);
    setSubmitting(true);

    try {
      const result = await signUp(parsed.data.email, parsed.data.password);
      if (result.error) {
        setFormError(authErrorMessage(result.error, GENERIC_SIGN_UP_ERROR));
        return;
      }
      if (result.requiresEmailConfirmation) {
        setAwaitingConfirmation(true);
      }
      // Otherwise the SIGNED_IN event drives the redirect; nothing to do here.
    } catch {
      setFormError(
        "We could not reach the authentication service. Check your connection and try again.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  if (awaitingConfirmation) {
    return (
      <div className="auth-success" role="status">
        <span className="auth-success__ring" aria-hidden="true">
          <IconCheck />
        </span>
        <h2>Check your inbox</h2>
        <p>
          We sent a confirmation link to <strong>{email}</strong>. Open it to
          activate your account, then sign in.
        </p>
        <Link className="btn btn--quiet btn--block" to="/sign-in">
          <IconArrowLeft /> Back to sign in
        </Link>
      </div>
    );
  }

  return (
    <form className="auth-form" onSubmit={handleSubmit} noValidate>
      {formError ? <Alert>{formError}</Alert> : null}

      <Field
        id="sign-up-email"
        label="Work email"
        type="email"
        name="email"
        autoComplete="email"
        inputMode="email"
        autoFocus
        placeholder="you@company.com"
        value={email}
        disabled={submitting}
        error={fieldErrors.email}
        onChange={(event) => {
          setEmail(event.target.value);
          setFormError(null);
        }}
      />

      <Field
        id="sign-up-password"
        label="Password"
        type="password"
        name="password"
        autoComplete="new-password"
        placeholder={`At least ${AUTH_PASSWORD_MIN_LENGTH} characters`}
        value={password}
        disabled={submitting}
        error={fieldErrors.password}
        hint="Use a unique passphrase. It is hashed by Supabase Auth, never stored here."
        onChange={(event) => {
          setPassword(event.target.value);
          setFormError(null);
        }}
      />

      <Field
        id="sign-up-confirm"
        label="Confirm password"
        type="password"
        name="confirmPassword"
        autoComplete="new-password"
        placeholder="Repeat your password"
        value={confirmPassword}
        disabled={submitting}
        error={fieldErrors.confirmPassword}
        onChange={(event) => {
          setConfirmPassword(event.target.value);
          setFormError(null);
        }}
      />

      <Button
        type="submit"
        className="btn--block"
        loading={submitting}
        loadingLabel="Creating account…"
        icon={<IconArrowRight />}
      >
        Create account
      </Button>

      <p className="auth-form__assurance">
        <IconLock /> Sessions are issued by Supabase Auth and enforced by Row
        Level Security.
      </p>

      <p className="auth-form__switch">
        Already have an account? <Link to="/sign-in">Sign in</Link>
      </p>
    </form>
  );
}
