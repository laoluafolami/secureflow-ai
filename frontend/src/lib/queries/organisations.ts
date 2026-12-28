import type { PostgrestError, SupabaseClient } from "@supabase/supabase-js";

import {
  assignableRoleSchema,
  assignableStatusSchema,
  myMembershipRowSchema,
  organisationCreateSchema,
  organisationIdSchema,
  organisationInviteInputSchema,
  organisationInviteResultSchema,
  organisationMemberRowSchema,
  organisationNameSchema,
  userIdSchema,
  type AssignableRole,
  type AssignableStatus,
  type MyMembership,
  type OrganisationInviteResult,
  type OrganisationMember,
} from "../schemas/organisation";
import { supabase } from "../supabaseClient";

/**
 * Organisation reads and writes (Phase 2 P2.4–P2.8).
 *
 * Reads run on the shared browser client with the user's own JWT, so the
 * tenancy RLS policies are the boundary. Writes never touch the tenancy
 * tables directly (clients hold SELECT only): every mutation calls one of
 * the audited SECURITY DEFINER RPCs, which verify the caller's membership
 * and rank and refuse by construction when the caller lacks permission.
 * Nothing accepts a caller-supplied actor id — identity always comes from
 * the verified session.
 */

const MEMBERS_TABLE = "organisation_members";
const MY_MEMBERSHIP_COLUMNS =
  "org_id, user_id, role, status, organisation:organisations(id, name, slug, is_personal, created_by)";
const MEMBER_COLUMNS = "org_id, user_id, role, status";

export type OrganisationErrorCode =
  | "not_authenticated"
  | "invalid_input"
  | "query_failed"
  | "invalid_data";

export class OrganisationQueryError extends Error {
  readonly code: OrganisationErrorCode;

  constructor(
    code: OrganisationErrorCode,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = "OrganisationQueryError";
    this.code = code;
  }
}

function queryErrorToOrganisationError(
  error: PostgrestError,
  action: string,
): OrganisationQueryError {
  // 42501 covers permission-denied from the RPC guards; 23514 is a refused
  // state transition (e.g. removing the last owner); 22023 bad input.
  const message =
    error.code === "42501"
      ? "You do not have permission to perform that action in this organisation."
      : error.code === "23514"
        ? "That change is not allowed for the member's current state."
        : error.code === "22023"
          ? "That value is not valid for this change."
          : `Unable to ${action} your organisations.`;
  return new OrganisationQueryError("query_failed", message, { cause: error });
}

function invalidDataError(cause?: unknown): OrganisationQueryError {
  return new OrganisationQueryError(
    "invalid_data",
    "The organisation data returned by the server was not in the expected shape.",
    { cause },
  );
}

function inputError(error: { issues: ReadonlyArray<{ message: string }> }) {
  return new OrganisationQueryError(
    "invalid_input",
    error.issues[0]?.message ?? "Organisation data is invalid.",
    { cause: error },
  );
}

async function requireUserId(client: SupabaseClient): Promise<string> {
  const { data, error } = await client.auth.getUser();
  if (error || !data.user) {
    throw new OrganisationQueryError(
      "not_authenticated",
      "Your session could not be verified. Sign in again.",
      { cause: error ?? undefined },
    );
  }
  if (!userIdSchema.safeParse(data.user.id).success) {
    throw new OrganisationQueryError(
      "not_authenticated",
      "Your session could not be verified. Sign in again.",
    );
  }
  return data.user.id;
}

function parseUuidResult(data: unknown): string {
  const parsed = organisationIdSchema.safeParse(data);
  if (!parsed.success) {
    throw invalidDataError(parsed.error);
  }
  return parsed.data;
}

async function rpcUuid(
  client: SupabaseClient,
  fn: string,
  args: Record<string, unknown>,
  action: string,
): Promise<string> {
  const { data, error } = await client.rpc(fn, args);
  if (error) {
    throw queryErrorToOrganisationError(error, action);
  }
  return parseUuidResult(data);
}

async function rpcBoolean(
  client: SupabaseClient,
  fn: string,
  args: Record<string, unknown>,
  action: string,
): Promise<boolean> {
  const { data, error } = await client.rpc(fn, args);
  if (error) {
    throw queryErrorToOrganisationError(error, action);
  }
  if (data !== true) {
    throw invalidDataError();
  }
  return true;
}

/**
 * The signed-in user's memberships joined with each organisation, excluding
 * removed memberships. Suspended memberships are included so the UI can
 * explain restricted access instead of silently hiding the organisation.
 */
export async function getMyMemberships(
  client: SupabaseClient = supabase,
): Promise<MyMembership[]> {
  const userId = await requireUserId(client);
  const { data, error } = await client
    .from(MEMBERS_TABLE)
    .select(MY_MEMBERSHIP_COLUMNS)
    .eq("user_id", userId)
    .neq("status", "removed");

  if (error) {
    throw queryErrorToOrganisationError(error, "load");
  }

  const memberships: MyMembership[] = [];
  for (const row of data ?? []) {
    const parsed = myMembershipRowSchema.safeParse(row);
    if (!parsed.success) {
      throw invalidDataError(parsed.error);
    }
    if (parsed.data.user_id !== userId) {
      throw invalidDataError();
    }
    memberships.push(parsed.data);
  }
  return memberships;
}

/**
 * Idempotently provisions the caller's personal organisation and returns
 * its id. Safe to call on every sign-in (Phase 2 P2.5).
 */
export async function ensurePersonalOrganisation(
  name: string = "Personal workspace",
  client: SupabaseClient = supabase,
): Promise<string> {
  const parsed = organisationNameSchema.safeParse(name);
  if (!parsed.success) {
    throw inputError(parsed.error);
  }
  await requireUserId(client);
  return rpcUuid(
    client,
    "ensure_personal_organisation",
    { p_name: parsed.data },
    "prepare",
  );
}

/** Creates a shared organisation owned by the caller. */
export async function createOrganisation(
  input: { readonly name: string },
  client: SupabaseClient = supabase,
): Promise<string> {
  const parsed = organisationCreateSchema.safeParse(input);
  if (!parsed.success) {
    throw inputError(parsed.error);
  }
  await requireUserId(client);
  return rpcUuid(
    client,
    "create_organisation",
    { p_name: parsed.data.name, p_personal: false },
    "create",
  );
}

/** Soft-deletes an organisation the caller administers at admin rank or above. */
export async function deleteOrganisation(
  orgId: string,
  client: SupabaseClient = supabase,
): Promise<boolean> {
  if (!organisationIdSchema.safeParse(orgId).success) {
    throw new OrganisationQueryError("invalid_input", "Invalid organisation.");
  }
  await requireUserId(client);
  return rpcBoolean(client, "delete_organisation", { p_org: orgId }, "delete");
}

/** Every membership row of one organisation the caller belongs to (RLS-scoped). */
export async function listOrganisationMembers(
  orgId: string,
  client: SupabaseClient = supabase,
): Promise<OrganisationMember[]> {
  if (!organisationIdSchema.safeParse(orgId).success) {
    throw new OrganisationQueryError("invalid_input", "Invalid organisation.");
  }
  await requireUserId(client);
  const { data, error } = await client
    .from(MEMBERS_TABLE)
    .select(MEMBER_COLUMNS)
    .eq("org_id", orgId);

  if (error) {
    throw queryErrorToOrganisationError(error, "load");
  }

  const members: OrganisationMember[] = [];
  for (const row of data ?? []) {
    const parsed = organisationMemberRowSchema.safeParse(row);
    if (!parsed.success) {
      throw invalidDataError(parsed.error);
    }
    members.push(parsed.data);
  }
  return members;
}

export async function setMemberRole(
  orgId: string,
  targetUserId: string,
  role: AssignableRole,
  client: SupabaseClient = supabase,
): Promise<boolean> {
  if (
    !organisationIdSchema.safeParse(orgId).success ||
    !userIdSchema.safeParse(targetUserId).success
  ) {
    throw new OrganisationQueryError("invalid_input", "Invalid member selection.");
  }
  const parsed = assignableRoleSchema.safeParse(role);
  if (!parsed.success) {
    throw inputError(parsed.error);
  }
  await requireUserId(client);
  return rpcBoolean(
    client,
    "set_member_role",
    { p_org: orgId, p_user: targetUserId, p_role: parsed.data },
    "update",
  );
}

export async function setMemberStatus(
  orgId: string,
  targetUserId: string,
  status: AssignableStatus,
  client: SupabaseClient = supabase,
): Promise<boolean> {
  if (
    !organisationIdSchema.safeParse(orgId).success ||
    !userIdSchema.safeParse(targetUserId).success
  ) {
    throw new OrganisationQueryError("invalid_input", "Invalid member selection.");
  }
  const parsed = assignableStatusSchema.safeParse(status);
  if (!parsed.success) {
    throw inputError(parsed.error);
  }
  await requireUserId(client);
  return rpcBoolean(
    client,
    "set_member_status",
    { p_org: orgId, p_user: targetUserId, p_status: parsed.data },
    "update",
  );
}

/** The only path that grants `owner`; the caller must be an active owner. */
export async function transferOwnership(
  orgId: string,
  targetUserId: string,
  client: SupabaseClient = supabase,
): Promise<boolean> {
  if (
    !organisationIdSchema.safeParse(orgId).success ||
    !userIdSchema.safeParse(targetUserId).success
  ) {
    throw new OrganisationQueryError("invalid_input", "Invalid member selection.");
  }
  await requireUserId(client);
  return rpcBoolean(
    client,
    "transfer_ownership",
    { p_org: orgId, p_user: targetUserId },
    "transfer ownership in",
  );
}

const INVITE_ERROR_MESSAGES: Record<string, string> = {
  personal_organisation:
    "Personal workspaces are single-user. Create a team organisation to invite members.",
  forbidden: "Only organisation admins and owners can invite members.",
  already_member: "That email already belongs to a member of this organisation.",
  email_already_registered:
    "That email is registered but could not be added automatically. Ask them to sign in, then try again.",
  invalid_email: "Enter a valid email address.",
  invalid_role: "That role cannot be granted by invitation.",
  organisation_not_found: "That organisation is no longer available.",
};

async function functionErrorCode(cause: unknown): Promise<string> {
  const context = (cause as { context?: unknown } | null)?.context;
  if (
    typeof context === "object" &&
    context !== null &&
    "json" in context &&
    typeof (context as Response).json === "function"
  ) {
    try {
      const body = (await (context as Response).clone().json()) as {
        error?: unknown;
      };
      if (typeof body.error === "string") return body.error;
    } catch {
      // Fall through to the generic message.
    }
  }
  return "invite_failed";
}

/**
 * Invites an email into a shared organisation through the org-membership
 * Edge Function. The function re-checks the caller's admin/owner rank; this
 * client only sends the request with the signed-in session.
 */
export async function inviteOrganisationMember(
  orgId: string,
  input: { readonly email: string; readonly role: AssignableRole },
  client: SupabaseClient = supabase,
): Promise<OrganisationInviteResult> {
  if (!organisationIdSchema.safeParse(orgId).success) {
    throw new OrganisationQueryError("invalid_input", "Invalid organisation.");
  }
  const parsed = organisationInviteInputSchema.safeParse(input);
  if (!parsed.success) {
    throw inputError(parsed.error);
  }
  await requireUserId(client);
  const { data, error } = await client.functions.invoke("org-membership", {
    body: {
      org_id: orgId,
      email: parsed.data.email,
      role: parsed.data.role,
    },
  });
  if (error) {
    const code = await functionErrorCode(error);
    throw new OrganisationQueryError(
      "query_failed",
      INVITE_ERROR_MESSAGES[code] ??
        "The invitation could not be sent. Try again in a moment.",
      { cause: error },
    );
  }
  const result = organisationInviteResultSchema.safeParse(data);
  if (!result.success) {
    throw invalidDataError(result.error);
  }
  return result.data;
}
