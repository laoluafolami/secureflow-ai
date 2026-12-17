import type { AuthError } from "@supabase/supabase-js";

/**
 * Maps Supabase Auth failures to short, safe, user-facing copy (plan T6).
 *
 * Raw provider messages are never rendered: they can contain internal detail
 * and they are not written for users. Unknown codes fall back to a neutral
 * message for the attempted action.
 */
const MESSAGES: Readonly<Record<string, string>> = {
  invalid_credentials: "That email and password do not match an account.",
  email_not_confirmed: "Confirm your email address before signing in.",
  email_exists: "An account with that email already exists. Sign in instead.",
  user_already_exists: "An account with that email already exists. Sign in instead.",
  weak_password: "Choose a stronger password and try again.",
  signup_disabled: "New accounts are currently unavailable.",
  provider_disabled: "Email sign-in is currently unavailable.",
  email_address_invalid: "Enter a valid email address.",
  validation_failed: "Check the details you entered and try again.",
  over_email_send_rate_limit: "Too many attempts. Wait a minute and try again.",
  over_request_rate_limit: "Too many attempts. Wait a minute and try again.",
  session_not_found: "Your session expired. Sign in again.",
  refresh_token_not_found: "Your session expired. Sign in again.",
};

/** A network failure has no `code`; surface a connection-specific message. */
function looksLikeNetworkFailure(error: AuthError): boolean {
  return error.status === 0 || /fetch|network/i.test(error.message);
}

export function authErrorMessage(error: AuthError | null, fallback: string): string | null {
  if (!error) {
    return null;
  }

  const code = error.code ?? "";
  const known = MESSAGES[code];
  if (known) {
    return known;
  }

  if (looksLikeNetworkFailure(error)) {
    return "We could not reach the authentication service. Check your connection and try again.";
  }

  return fallback;
}
