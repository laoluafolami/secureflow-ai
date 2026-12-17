/**
 * GitHub App webhook endpoint (architecture §9.4).
 * - Verifies HMAC-SHA256 (constant-time) against GITHUB_WEBHOOK_SECRET.
 * - Optional `x-secureflow-timestamp` (unix seconds) enforced within 300 s
 *   when the sender provides it; GitHub itself sends no timestamp header,
 *   so delivery dedupe is the replay guard for GitHub deliveries.
 * - Dedupes on X-GitHub-Delivery; always returns 200 for valid deliveries.
 * - `installation_repositories` payloads are recorded, never processed
 *   inline; the repo-sync worker (Phase 10 queue) consumes them.
 */
import {
  adminConfigFromEnv,
  insertRow,
  jsonResponse,
  patchRows,
  selectRows,
} from "../_shared/adminRest.ts";
import { verifyGitHubSignature } from "../_shared/githubApp.ts";

interface Account {
  id: number;
  login: string;
  type: string;
}
interface Installation {
  id: number;
  account: Account;
  suspended_at: string | null;
  permissions?: Record<string, string>;
}
interface Payload {
  action?: string;
  installation?: Installation;
  repository?: {
    id: number;
    full_name: string;
    default_branch: string | null;
    private: boolean;
    archived: boolean;
    owner: { id: number };
  };
}

const TIMESTAMP_WINDOW_SECONDS = 300;

async function handleInstallation(
  config: ReturnType<typeof adminConfigFromEnv>,
  payload: Payload,
): Promise<void> {
  const inst = payload.installation;
  if (!inst) return;
  const existing = await selectRows<{ id: string }>(
    config,
    "github_installations",
    `installation_id=eq.${inst.id}&select=id`,
  );
  if (existing.length === 0) {
    // Not bound to an organisation yet — the install callback binds it.
    // Record nothing here would lose the event, so keep the delivery row
    // (already inserted) as the record; binding happens via callback.
    return;
  }
  if (payload.action === "deleted" || payload.action === "suspend") {
    await patchRows(
      config,
      "github_installations",
      `installation_id=eq.${inst.id}`,
      { suspended_at: new Date().toISOString() },
    );
  } else if (payload.action === "unsuspend" || payload.action === "created") {
    await patchRows(
      config,
      "github_installations",
      `installation_id=eq.${inst.id}`,
      {
        suspended_at: inst.suspended_at ?? null,
        ...(inst.permissions ? { permissions: inst.permissions } : {}),
      },
    );
  }
}

async function handleRepository(
  config: ReturnType<typeof adminConfigFromEnv>,
  payload: Payload,
): Promise<void> {
  const repo = payload.repository;
  if (!repo) return;
  if (payload.action === "deleted") {
    await patchRows(
      config,
      "repositories",
      `github_repo_id=eq.${repo.id}`,
      { archived: true },
    );
    return;
  }
  await patchRows(config, "repositories", `github_repo_id=eq.${repo.id}`, {
    full_name: repo.full_name,
    default_branch: repo.default_branch,
    private: repo.private,
    archived: repo.archived,
  });
}

Deno.serve(async (req: Request) => {
  const secret = Deno.env.get("GITHUB_WEBHOOK_SECRET");
  if (!secret) return jsonResponse({ error: "not configured" }, 500);

  const rawBody = await req.text();
  const signature = req.headers.get("x-hub-signature-256");
  if (!(await verifyGitHubSignature(secret, rawBody, signature))) {
    return jsonResponse({ error: "invalid signature" }, 401);
  }

  const timestamp = req.headers.get("x-secureflow-timestamp");
  if (timestamp !== null) {
    const ts = Number(timestamp);
    if (
      !Number.isFinite(ts) ||
      Math.abs(Date.now() / 1000 - ts) > TIMESTAMP_WINDOW_SECONDS
    ) {
      return jsonResponse({ error: "stale delivery" }, 401);
    }
  }

  const deliveryId = req.headers.get("x-github-delivery") ??
    crypto.randomUUID();
  const event = req.headers.get("x-github-event") ?? "unknown";
  let payload: Payload;
  try {
    payload = JSON.parse(rawBody) as Payload;
  } catch {
    return jsonResponse({ error: "invalid json" }, 400);
  }

  const config = adminConfigFromEnv();
  const inserted = await insertRow(config, "webhook_deliveries", {
    delivery_id: deliveryId,
    event,
    action: payload.action ?? null,
    payload,
  });
  if (inserted.length === 0) {
    // Duplicate delivery — already processed.
    return jsonResponse({ ok: true, duplicate: true });
  }

  if (event === "installation") await handleInstallation(config, payload);
  else if (event === "repository") await handleRepository(config, payload);
  // installation_repositories: recorded above for the sync worker.
  else if (event === "installation_repositories") {
    const inst = payload.installation;
    if (inst?.permissions) {
      await patchRows(
        config,
        "github_installations",
        `installation_id=eq.${inst.id}`,
        { permissions: inst.permissions },
      ).catch(() => undefined);
    }
  }

  return jsonResponse({ ok: true });
});
