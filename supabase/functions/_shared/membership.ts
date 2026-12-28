/** Validation shared by org-membership and its tests. */

export const INVITABLE_ROLES = [
  "viewer",
  "developer",
  "security_manager",
  "admin",
] as const;

export type InvitableRole = (typeof INVITABLE_ROLES)[number];

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface InviteRequest {
  orgId: string;
  email: string;
  role: InvitableRole;
  redirectTo: string | null;
}

export type InviteValidation =
  | { ok: true; value: InviteRequest }
  | { ok: false; error: string };

/** Validates an invite payload from the browser; never trusts the caller. */
export function validateInviteRequest(body: unknown): InviteValidation {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return { ok: false, error: "invalid_request" };
  }
  const record = body as Record<string, unknown>;
  const orgId = typeof record.org_id === "string" ? record.org_id.trim() : "";
  if (!UUID_RE.test(orgId)) return { ok: false, error: "invalid_request" };

  const rawEmail = typeof record.email === "string" ? record.email.trim() : "";
  if (
    rawEmail.length === 0 || rawEmail.length > 254 || !EMAIL_RE.test(rawEmail)
  ) {
    return { ok: false, error: "invalid_email" };
  }

  const role = typeof record.role === "string" ? record.role : "";
  if (!(INVITABLE_ROLES as readonly string[]).includes(role)) {
    return { ok: false, error: "invalid_role" };
  }

  let redirectTo: string | null = null;
  if (typeof record.redirect_to === "string" && record.redirect_to.length > 0) {
    if (record.redirect_to.length > 500) {
      return { ok: false, error: "invalid_request" };
    }
    if (!/^https?:\/\/[^\s]+$/i.test(record.redirect_to)) {
      return { ok: false, error: "invalid_request" };
    }
    redirectTo = record.redirect_to;
  }

  return {
    ok: true,
    value: {
      orgId,
      email: rawEmail.toLowerCase(),
      role: role as InvitableRole,
      redirectTo,
    },
  };
}
