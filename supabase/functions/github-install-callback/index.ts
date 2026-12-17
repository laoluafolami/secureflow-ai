/**
 * GitHub App install callback (architecture §9.2). GitHub redirects here
 * with `?installation_id=…&state=…`. The state hash must match an unused,
 * unexpired row; the installation is then verified with the GitHub API
 * (App JWT) and bound to that organisation. State is marked used only
 * after a successful bind, and binding is idempotent per installation.
 * Env: GITHUB_APP_ID, GITHUB_APP_PRIVATE_KEY (PKCS#8 PEM).
 */
import {
  adminConfigFromEnv,
  jsonResponse,
  patchRows,
  selectRows,
  upsertRows,
} from "../_shared/adminRest.ts";
import { mintAppJwt, sha256Hex } from "../_shared/githubApp.ts";

interface InstallStateRow {
  id: string;
  org_id: string;
  actor_id: string;
  expires_at: string;
  used_at: string | null;
}
interface GhInstallation {
  id: number;
  account: { id: number; login: string; type: string };
  permissions?: Record<string, string>;
  suspended_at: string | null;
}

Deno.serve(async (req: Request) => {
  const appId = Deno.env.get("GITHUB_APP_ID");
  const privateKey = Deno.env.get("GITHUB_APP_PRIVATE_KEY");
  if (!appId || !privateKey) {
    return jsonResponse({ error: "not configured" }, 500);
  }

  const params = new URL(req.url).searchParams;
  const installationId = params.get("installation_id");
  const state = params.get("state");
  if (!installationId || !/^\d+$/.test(installationId) || !state) {
    return jsonResponse({ error: "missing parameters" }, 400);
  }

  const config = adminConfigFromEnv();
  const states = await selectRows<InstallStateRow>(
    config,
    "github_install_states",
    `state_hash=eq.${await sha256Hex(
      state,
    )}&select=id,org_id,actor_id,expires_at,used_at`,
  );
  const row = states[0];
  if (!row || row.used_at !== null || Date.parse(row.expires_at) < Date.now()) {
    return jsonResponse({ error: "invalid or expired state" }, 400);
  }

  let gh: GhInstallation;
  try {
    const jwt = await mintAppJwt(
      appId,
      privateKey,
      Math.floor(Date.now() / 1000),
    );
    const res = await fetch(
      `https://api.github.com/app/installations/${installationId}`,
      {
        headers: {
          Authorization: `Bearer ${jwt}`,
          Accept: "application/vnd.github+json",
        },
      },
    );
    if (!res.ok) return jsonResponse({ error: "github lookup failed" }, 502);
    gh = (await res.json()) as GhInstallation;
  } catch {
    return jsonResponse({ error: "github lookup failed" }, 502);
  }

  const bound = await upsertRows<{ id: string }>(
    config,
    "github_installations",
    [{
      installation_id: gh.id,
      account_login: gh.account.login,
      account_id: gh.account.id,
      account_type: gh.account.type,
      org_id: row.org_id,
      suspended_at: gh.suspended_at ?? null,
      permissions: gh.permissions ?? {},
    }],
    "installation_id",
  );

  await patchRows(
    config,
    "github_install_states",
    `id=eq.${row.id}`,
    { used_at: new Date().toISOString() },
  );
  await upsertRows(config, "audit_logs", [{
    org_id: row.org_id,
    actor_type: "user",
    actor_id: row.actor_id,
    action: "github.installation_bound",
    target_type: "github_installation",
    target_id: bound[0]?.id ?? null,
    metadata: { installation_id: gh.id, account_login: gh.account.login },
  }], "id").catch(() => undefined);

  return jsonResponse({ ok: true, organisation_id: row.org_id });
});
