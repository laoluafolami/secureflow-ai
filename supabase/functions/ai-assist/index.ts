import {
  type AssistConfig,
  assistConfigFromEnv,
  type AssistFinding,
  buildLocalAnswer,
  buildProviderMessages,
} from "../_shared/ai/assistant.ts";
import { corsPreflight, withCors } from "../_shared/cors.ts";

/**
 * ai-assist (Phase 9): explain a finding and suggest remediation. Runs with
 * the CALLER's JWT only (§9 — never the service-role key): the finding is
 * read through PostgREST under RLS, so a user can only ask about findings in
 * organisations they belong to. Platform JWT verification stays enabled.
 */

const RATE_LIMIT_PER_HOUR = 60;
const callsByUser = new Map<string, { windowStart: number; count: number }>();

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function rateLimited(userId: string): boolean {
  const now = Date.now();
  const entry = callsByUser.get(userId);
  if (!entry || now - entry.windowStart >= 3_600_000) {
    callsByUser.set(userId, { windowStart: now, count: 1 });
    return false;
  }
  entry.count += 1;
  return entry.count > RATE_LIMIT_PER_HOUR;
}

function userIdFromJwt(token: string): string | null {
  try {
    const payload = token.split(".")[1];
    if (!payload) return null;
    const json = JSON.parse(
      atob(payload.replace(/-/g, "+").replace(/_/g, "/")),
    );
    return typeof json.sub === "string" ? json.sub : null;
  } catch {
    return null;
  }
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function fetchFindingAsUser(
  supabaseUrl: string,
  anonKey: string,
  userJwt: string,
  orgId: string,
  findingId: string,
): Promise<AssistFinding | null> {
  const url =
    `${supabaseUrl}/rest/v1/findings?select=id,scanner_id,rule_id,category,severity,status,title` +
    `&id=eq.${findingId}&org_id=eq.${orgId}&limit=1`;
  const response = await fetch(url, {
    headers: {
      apikey: anonKey,
      authorization: `Bearer ${userJwt}`,
      accept: "application/json",
    },
  });
  if (!response.ok) return null;
  const rows: unknown = await response.json();
  if (!Array.isArray(rows) || rows.length === 0) return null;
  return rows[0] as AssistFinding;
}

async function askProvider(
  config: AssistConfig & { apiKey: string; baseUrl: string },
  finding: AssistFinding,
  question: string,
): Promise<string | null> {
  try {
    const response = await fetch(`${config.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${config.apiKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: config.model,
        messages: buildProviderMessages(finding, question),
      }),
    });
    if (!response.ok) return null;
    const body: unknown = await response.json();
    const content =
      (body as { choices?: Array<{ message?: { content?: unknown } }> })
        ?.choices?.[0]?.message?.content;
    return typeof content === "string" && content.length > 0 ? content : null;
  } catch {
    return null;
  }
}

async function handle(req: Request): Promise<Response> {
  if (req.method !== "POST") {
    return jsonResponse({ error: "method_not_allowed" }, 405);
  }

  const authorization = req.headers.get("authorization") ?? "";
  const userJwt = authorization.startsWith("Bearer ")
    ? authorization.slice(7)
    : "";
  const userId = userJwt.length > 0 ? userIdFromJwt(userJwt) : null;
  if (userId === null) return jsonResponse({ error: "unauthorized" }, 401);
  if (rateLimited(userId)) return jsonResponse({ error: "rate_limited" }, 429);

  const supabaseUrl = Deno.env.get("SUPABASE_URL")?.trim() ?? "";
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY")?.trim() ?? "";
  if (supabaseUrl.length === 0 || anonKey.length === 0) {
    return jsonResponse({ error: "not_configured" }, 500);
  }

  let body: { org_id?: unknown; finding_id?: unknown; question?: unknown };
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: "invalid_json" }, 400);
  }
  const orgId = typeof body.org_id === "string" ? body.org_id : "";
  const findingId = typeof body.finding_id === "string" ? body.finding_id : "";
  const question = typeof body.question === "string" ? body.question : "";
  if (
    !UUID_RE.test(orgId) || !UUID_RE.test(findingId) || question.length > 2000
  ) {
    return jsonResponse({ error: "invalid_request" }, 400);
  }

  const finding = await fetchFindingAsUser(
    supabaseUrl,
    anonKey,
    userJwt,
    orgId,
    findingId,
  );
  if (finding === null) {
    return jsonResponse({ error: "finding_not_visible" }, 404);
  }

  const config = assistConfigFromEnv(Deno.env);
  if (config.apiKey !== null && config.baseUrl !== null) {
    const answer = await askProvider(
      { ...config, apiKey: config.apiKey, baseUrl: config.baseUrl },
      finding,
      question,
    );
    if (answer !== null) {
      return jsonResponse({
        mode: "provider",
        model: config.model,
        answer,
        finding_id: findingId,
      });
    }
  }
  return jsonResponse({
    mode: "local",
    answer: buildLocalAnswer(finding, question),
    finding_id: findingId,
  });
}

Deno.serve(async (req: Request) => {
  const preflight = corsPreflight(req);
  if (preflight !== null) return preflight;
  return withCors(req, await handle(req));
});
