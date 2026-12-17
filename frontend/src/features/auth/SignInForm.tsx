import { Link } from "react-router-dom";
import { useState, type FormEvent } from "react";

import { Alert } from "../../components/Alert";
import { Button } from "../../components/Button";
import { Field } from "../../components/Field";
import { IconArrowRight } from "../../components/icons";
import { signInSchema } from "../../lib/schemas/auth";
import { zodFieldErrors, type FieldErrors } from "../../lib/zodFieldErrors";
import { authErrorMessage } from "./authErrorMessage";
import { useAuth } from "./AuthProvider";

const GENERIC_SIGN_IN_ERROR = "We could not sign you in. Try again.";

/**
 * Email + password sign-in (plan T6).
 *
 * The form never decides that authentication succeeded: `AuthProvider` moves to
 * `authenticated` from the Supabase auth event, and the guest-only route then
 * performs the redirect to the page the user originally asked for.
 */
export function SignInForm() {
  const { signIn } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) {
      return;
    }

    const parsed = signInSchema.safeParse({ email, password });
    if (!parsed.success) {
      setFieldErrors(zodFieldErrors(parsed.error.issues));
      setFormError(null);
      return;
    }

    setFieldErrors({});
    setFormError(null);
    setSubmitting(true);

    try {
      const error = await signIn(parsed.data.email, parsed.data.password);
      setFormError(authErrorMessage(error, GENERIC_SIGN_IN_ERROR));
    } catch {
      setFormError(
        "We could not reach the authentication service. Check your connection and try again.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form className="auth-form" onSubmit={handleSubmit} noValidate>
      {formError ? <Alert>{formError}</Alert> : null}

      <Field
        id="sign-in-email"
        label="Email address"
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
        id="sign-in-password"
        label="Password"
        type="password"
        name="password"
        autoComplete="current-password"
        placeholder="Your password"
        value={password}
        disabled={submitting}
        error={fieldErrors.password}
        onChange={(event) => {
          setPassword(event.target.value);
          setFormError(null);
        }}
      />

      <Button
        type="submit"
        className="btn--block"
        loading={submitting}
        loadingLabel="Verifying…"
        icon={<IconArrowRight />}
      >
        Sign in
      </Button>

      <p className="auth-form__switch">
        New to SecureFlow? <Link to="/sign-up">Create an account</Link>
      </p>
    </form>
  );
}
