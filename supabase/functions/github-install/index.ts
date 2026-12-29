/**
 * Starts the GitHub App install flow for an organisation (architecture §9.2).
 * Caller must present a user JWT and be an active admin/owner of `org_id`.
 * Creates a single-use, 10-minute `state` (only its SHA-256 hash is stored)
 * and returns the GitHub install URL to redirect the user to.
 */
import {
  adminConfigFromEnv,
  insertRow,
  jsonResponse,
  selectRows,
} from "../_shared/adminRest.ts";
import { newInstallState, sha256Hex } from "../_shared/githubApp.ts";
import { corsPreflight, withCors } from "../_shared/cors.ts";

const ROLE_RANK: Record<string, number> = {
  viewer: 1,
  developer: 2,
  security_manager: 3,
  admin: 4,
  owner: 5,
};

async function handle(req: Request): Promise<Response> {
  const appSlug = Deno.env.get("GITHUB_APP_SLUG");
  if (!appSlug) return jsonResponse({ error: "not configured" }, 500);
  if (req.method !== "POST") return jsonResponse({ error: "method" }, 405);

  const authHeader = req.headers.get("Authorization") ?? "";
  const userJwt = authHeader.replace(/^Bearer\s+/i, "");
  if (!userJwt) return jsonResponse({ error: "unauthorized" }, 401);

  const config = adminConfigFromEnv();
  const userRes = await fetch(`${config.url}/auth/v1/user`, {
    headers: {
      apikey: config.serviceKey,
      Authorization: `Bearer ${userJwt}`,
    },
  });
  if (!userRes.ok) return jsonResponse({ error: "unauthorized" }, 401);
  const user = (await userRes.json()) as { id: string };

  const body = (await req.json().catch(() => null)) as {
    org_id?: string;
  } | null;
  const orgId = body?.org_id ?? null;
  if (!orgId || !/^[0-9a-f-]{36}$/i.test(orgId)) {
    return jsonResponse({ error: "org_id required" }, 400);
  }

  const memberships = await selectRows<{ role: string; status: string }>(
    config,
    "organisation_members",
    `org_id=eq.${orgId}&user_id=eq.${user.id}&select=role,status`,
  );
  const membership = memberships[0];
  if (
    !membership ||
    membership.status !== "active" ||
    (ROLE_RANK[membership.role] ?? 0) < 4
  ) {
    return jsonResponse({ error: "forbidden" }, 403);
  }

  const state = newInstallState();
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
  await insertRow(config, "github_install_states", {
    state_hash: await sha256Hex(state),
    org_id: orgId,
    actor_id: user.id,
    expires_at: expiresAt,
  });

  const url =
    `https://github.com/apps/${appSlug}/installations/new?state=${state}`;
  return jsonResponse({ url, expires_at: expiresAt });
}

Deno.serve(async (req: Request) => {
  const preflight = corsPreflight(req);
  if (preflight !== null) return preflight;
  return withCors(req, await handle(req));
});
