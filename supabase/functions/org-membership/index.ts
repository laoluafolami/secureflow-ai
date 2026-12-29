import {
  adminConfigFromEnv,
  jsonResponse,
  selectRows,
} from "../_shared/adminRest.ts";
import { validateInviteRequest } from "../_shared/membership.ts";
import { corsPreflight, withCors } from "../_shared/cors.ts";

/**
 * org-membership: invite a user by email into a shared organisation.
 *
 * Runs with platform JWT verification enabled (config.toml). The caller's
 * JWT is checked with Auth, then their membership is read with the service
 * role to confirm they are an active admin or owner of the target
 * organisation. Only after that does the function call the Auth admin invite
 * endpoint; the service-role key never leaves this function.
 */

interface AuthUser {
  id: string;
  email?: string;
}

interface MembershipRow {
  role: string;
  status: string;
}

interface OrganisationRow {
  is_personal: boolean;
  deleted_at: string | null;
}

class HttpError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

function serviceHeaders(
  serviceKey: string,
  extra?: Record<string, string>,
): HeadersInit {
  return {
    apikey: serviceKey,
    authorization: `Bearer ${serviceKey}`,
    "content-type": "application/json",
    ...extra,
  };
}

async function callerFromJwt(
  config: { url: string; serviceKey: string },
  anonKey: string,
  userJwt: string,
): Promise<string> {
  const res = await fetch(`${config.url}/auth/v1/user`, {
    headers: {
      apikey: anonKey,
      authorization: `Bearer ${userJwt}`,
    },
  });
  if (!res.ok) throw new HttpError(401, "unauthorized");
  const body = (await res.json()) as { id?: unknown };
  if (typeof body.id !== "string" || body.id.length === 0) {
    throw new HttpError(401, "unauthorized");
  }
  return body.id;
}

async function assertCanInvite(
  config: { url: string; serviceKey: string },
  callerId: string,
  orgId: string,
): Promise<void> {
  const organisations = await selectRows<OrganisationRow>(
    config,
    "organisations",
    `id=eq.${orgId}&select=is_personal,deleted_at`,
  );
  const organisation = organisations[0];
  if (!organisation || organisation.deleted_at !== null) {
    throw new HttpError(404, "organisation_not_found");
  }
  if (organisation.is_personal) {
    throw new HttpError(409, "personal_organisation");
  }
  const memberships = await selectRows<MembershipRow>(
    config,
    "organisation_members",
    `org_id=eq.${orgId}&user_id=eq.${callerId}&select=role,status`,
  );
  const membership = memberships[0];
  if (
    !membership ||
    membership.status !== "active" ||
    (membership.role !== "admin" && membership.role !== "owner")
  ) {
    throw new HttpError(403, "forbidden");
  }
}

/** Looks up an existing Auth user by email, paging through the admin list. */
async function findAuthUserIdByEmail(
  config: { url: string; serviceKey: string },
  email: string,
): Promise<string | null> {
  for (let page = 1; page <= 10; page++) {
    const res = await fetch(
      `${config.url}/auth/v1/admin/users?page=${page}&per_page=1000`,
      { headers: serviceHeaders(config.serviceKey) },
    );
    if (!res.ok) return null;
    const body = (await res.json()) as { users?: AuthUser[] } | AuthUser[];
    const users = Array.isArray(body) ? body : body.users ?? [];
    const match = users.find(
      (user) =>
        typeof user.email === "string" && user.email.toLowerCase() === email,
    );
    if (match) return match.id;
    if (users.length < 1000) break;
  }
  return null;
}

/** Sends the Auth invite email for a user that does not exist yet. */
async function inviteNewUser(
  config: { url: string; serviceKey: string },
  email: string,
  orgId: string,
  redirectTo: string | null,
): Promise<string> {
  const query = redirectTo
    ? `?redirect_to=${encodeURIComponent(redirectTo)}`
    : "";
  const res = await fetch(`${config.url}/auth/v1/invite${query}`, {
    method: "POST",
    headers: serviceHeaders(config.serviceKey),
    body: JSON.stringify({ email, data: { invited_org_id: orgId } }),
  });
  if (!res.ok) {
    const text = await res.text();
    if (res.status === 422 || res.status === 400) {
      if (/registered|exists/i.test(text)) {
        throw new HttpError(409, "email_already_registered");
      }
    }
    throw new HttpError(502, "invite_failed");
  }
  const body = (await res.json()) as { id?: unknown };
  if (typeof body.id !== "string" || body.id.length === 0) {
    throw new HttpError(502, "invite_failed");
  }
  return body.id;
}

async function insertInvitedMembership(
  config: { url: string; serviceKey: string },
  orgId: string,
  userId: string,
  role: string,
): Promise<void> {
  const res = await fetch(
    `${config.url}/rest/v1/organisation_members?on_conflict=org_id,user_id`,
    {
      method: "POST",
      headers: serviceHeaders(config.serviceKey, {
        prefer: "resolution=ignore-duplicates,return=representation",
      }),
      body: JSON.stringify({
        org_id: orgId,
        user_id: userId,
        role,
        status: "invited",
      }),
    },
  );
  if (!res.ok) throw new HttpError(500, "membership_write_failed");
  const rows = (await res.json()) as unknown[];
  if (rows.length === 0) throw new HttpError(409, "already_member");
}

async function auditInvite(
  config: { url: string; serviceKey: string },
  orgId: string,
  actorId: string,
  targetId: string,
  email: string,
  role: string,
  invitationSent: boolean,
): Promise<void> {
  await fetch(`${config.url}/rest/v1/audit_logs`, {
    method: "POST",
    headers: serviceHeaders(config.serviceKey),
    body: JSON.stringify({
      org_id: orgId,
      actor_type: "user",
      actor_id: actorId,
      action: "organisation.member_invited",
      target_type: "organisation_member",
      target_id: targetId,
      metadata: { email, role, invitation_sent: invitationSent },
    }),
  });
}

async function handle(req: Request): Promise<Response> {
  if (req.method !== "POST") {
    return jsonResponse({ error: "method_not_allowed" }, 405);
  }

  const authorization = req.headers.get("authorization") ?? "";
  const userJwt = authorization.startsWith("Bearer ")
    ? authorization.slice(7)
    : "";
  if (userJwt.length === 0) return jsonResponse({ error: "unauthorized" }, 401);

  const anonKey = Deno.env.get("SUPABASE_ANON_KEY")?.trim() ?? "";
  if (anonKey.length === 0) {
    return jsonResponse({ error: "not_configured" }, 500);
  }

  let config: { url: string; serviceKey: string };
  try {
    config = adminConfigFromEnv();
  } catch {
    return jsonResponse({ error: "not_configured" }, 500);
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: "invalid_json" }, 400);
  }
  const validation = validateInviteRequest(body);
  if (!validation.ok) return jsonResponse({ error: validation.error }, 400);
  const invite = validation.value;

  try {
    const callerId = await callerFromJwt(config, anonKey, userJwt);
    await assertCanInvite(config, callerId, invite.orgId);

    const existingUserId = await findAuthUserIdByEmail(config, invite.email);
    let userId: string;
    let invitationSent = false;

    if (existingUserId !== null) {
      userId = existingUserId;
    } else {
      userId = await inviteNewUser(
        config,
        invite.email,
        invite.orgId,
        invite.redirectTo,
      );
      invitationSent = true;
    }

    await insertInvitedMembership(config, invite.orgId, userId, invite.role);
    await auditInvite(
      config,
      invite.orgId,
      callerId,
      userId,
      invite.email,
      invite.role,
      invitationSent,
    );

    return jsonResponse({
      status: invitationSent ? "invited" : "added",
      user_id: userId,
      email: invite.email,
      role: invite.role,
      invitation_sent: invitationSent,
    }, 201);
  } catch (error) {
    if (error instanceof HttpError) {
      return jsonResponse({ error: error.code }, error.status);
    }
    return jsonResponse({ error: "invite_failed" }, 500);
  }
}

Deno.serve(async (req: Request) => {
  const preflight = corsPreflight(req);
  if (preflight !== null) return preflight;
  return withCors(req, await handle(req));
});
