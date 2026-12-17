import { hasValidSharedSecret } from "../_shared/auth.ts";

/**
 * admin-maintenance (Phase 10): operator-only housekeeping, authenticated by
 * ADMIN_MAINTENANCE_SECRET as its first statement (platform JWT verification
 * is disabled for this function, §9). POST {"action":"retention_sweep"} runs
 * the retention RPC; {"action":"dispatch_status"} reports the dispatch row.
 * Never accepts user JWTs.
 */

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

async function callRpc(
  supabaseUrl: string,
  serviceKey: string,
  fn: string,
): Promise<unknown> {
  const response = await fetch(`${supabaseUrl}/rest/v1/rpc/${fn}`, {
    method: "POST",
    headers: {
      apikey: serviceKey,
      authorization: `Bearer ${serviceKey}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({}),
  });
  if (!response.ok) throw new Error(`rpc ${fn} failed: ${response.status}`);
  return await response.json();
}

Deno.serve(async (req: Request) => {
  if (!hasValidSharedSecret(req, Deno.env, "ADMIN_MAINTENANCE_SECRET")) {
    return jsonResponse({ error: "unauthorized" }, 401);
  }
  if (req.method !== "POST") {
    return jsonResponse({ error: "method_not_allowed" }, 405);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL")?.trim() ?? "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")?.trim() ?? "";
  if (supabaseUrl.length === 0 || serviceKey.length === 0) {
    return jsonResponse({ error: "not_configured" }, 500);
  }

  let action: string;
  try {
    const body: unknown = await req.json();
    action = typeof (body as { action?: unknown })?.action === "string"
      ? (body as { action: string }).action
      : "";
  } catch {
    return jsonResponse({ error: "invalid_json" }, 400);
  }

  try {
    if (action === "retention_sweep") {
      const swept = await callRpc(supabaseUrl, serviceKey, "retention_sweep");
      return jsonResponse({ ok: true, swept });
    }
    if (action === "dispatch_status") {
      const dispatch = await callRpc(
        supabaseUrl,
        serviceKey,
        "queue_dispatch_status",
      );
      return jsonResponse({ ok: true, dispatch });
    }
    return jsonResponse({ error: "unknown_action" }, 400);
  } catch (err) {
    return jsonResponse(
      {
        ok: false,
        error: err instanceof Error ? err.message : "maintenance_failed",
      },
      502,
    );
  }
});
