import { hasValidSharedSecret } from "../_shared/auth.ts";

/**
 * queue-worker (Phase 10): authenticated by QUEUE_WORKER_SECRET as its first
 * statement (platform JWT verification is disabled for this function, §9).
 * One invocation = one unit of work: run the retention sweep via the
 * service-role RPC and switch the dispatch row back to idle. pg_cron drives
 * dispatch every 30 s (docs/operations.md); this worker never accepts user
 * JWTs and never exposes the service-role key to clients.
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
  args: Record<string, unknown>,
): Promise<unknown> {
  const response = await fetch(`${supabaseUrl}/rest/v1/rpc/${fn}`, {
    method: "POST",
    headers: {
      apikey: serviceKey,
      authorization: `Bearer ${serviceKey}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(args),
  });
  if (!response.ok) throw new Error(`rpc ${fn} failed: ${response.status}`);
  return await response.json();
}

Deno.serve(async (req: Request) => {
  if (!hasValidSharedSecret(req, Deno.env, "QUEUE_WORKER_SECRET")) {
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

  try {
    const swept = await callRpc(supabaseUrl, serviceKey, "retention_sweep", {});
    await callRpc(supabaseUrl, serviceKey, "record_dispatch_outcome", {
      p_status: "succeeded",
      p_request_id: null,
      p_error: null,
    });
    return jsonResponse({ ok: true, swept });
  } catch (err) {
    const message = err instanceof Error ? err.message : "worker_failed";
    try {
      await callRpc(supabaseUrl, serviceKey, "record_dispatch_outcome", {
        p_status: "failed",
        p_request_id: null,
        p_error: message.slice(0, 500),
      });
    } catch {
      // Dispatch bookkeeping must never mask the original failure.
    }
    return jsonResponse({ ok: false, error: message }, 502);
  }
});
