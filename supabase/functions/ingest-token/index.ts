import {
  type AdminConfig,
  adminConfigFromEnv,
  insertRow,
  jsonResponse,
  selectRows,
} from "../_shared/adminRest.ts";
import {
  decodeJwtSegment,
  type Jwk,
  mintIngestJwt,
  validateGitHubClaims,
  verifyRs256Jwt,
} from "../_shared/oidc.ts";

/**
 * ingest-token (architecture v3.2 §9.3): exchange a GitHub Actions OIDC
 * token for a scoped 15-minute ingest JWT. Any failure returns the same
 * generic 401 body (no oracle detail); failures for a known repository
 * additionally write an `oidc.exchange_failed` audit row.
 */

const JWKS_URL = "https://token.actions.githubusercontent.com/.well-known/jwks";
const JWKS_TTL_MS = 10 * 60 * 1000;
const JWKS_REFETCH_COOLDOWN_MS = 60 * 1000;
const RATE_LIMIT_PER_HOUR = 100;
const INGEST_TTL_SECONDS = 15 * 60;

interface JwksCache {
  keys: Map<string, Jwk>;
  fetchedAt: number;
  refetchAt: number;
}

let cache: JwksCache | null = null;

async function fetchJwks(): Promise<Map<string, Jwk>> {
  const keys = new Map<string, Jwk>();
  const response = await fetch(JWKS_URL, {
    headers: { accept: "application/json" },
  });
  if (!response.ok) throw new Error("jwks unavailable");
  const body: unknown = await response.json();
  const list = (body as { keys?: unknown } | null)?.keys;
  if (Array.isArray(list)) {
    for (const key of list) {
      if (
        typeof key === "object" && key !== null &&
        typeof (key as Jwk).kid === "string"
      ) {
        const jwk = key as Jwk;
        keys.set(jwk.kid as string, jwk);
      }
    }
  }
  return keys;
}

/**
 * Module-scope JWKS cache (§9.3): TTL-cached; an unknown kid triggers one
 * rate-limited refetch (at most one per minute) to tolerate key rotation
 * without opening a refetch-amplification hole.
 */
async function getKey(kid: string): Promise<Jwk | null> {
  const now = Date.now();
  if (cache === null || now - cache.fetchedAt > JWKS_TTL_MS) {
    cache = { keys: await fetchJwks(), fetchedAt: now, refetchAt: 0 };
  }
  const hit = cache.keys.get(kid);
  if (hit) return hit;
  if (now < cache.refetchAt) return null;
  cache.refetchAt = now + JWKS_REFETCH_COOLDOWN_MS;
  cache.keys = await fetchJwks();
  cache.fetchedAt = now;
  return cache.keys.get(kid) ?? null;
}

function unauthorized(): Response {
  return jsonResponse({ error: "unauthorized" }, 401);
}

interface RepoLookup {
  repositoryUuid: string;
  projectId: string;
  orgId: string;
}

async function findRepository(
  config: AdminConfig,
  githubRepoId: number,
): Promise<RepoLookup | null> {
  const repos = await selectRows<{
    id: string;
    project_id: string;
  }>(
    config,
    "repositories",
    `github_repo_id=eq.${githubRepoId}&select=id,project_id&limit=1`,
  );
  const repo = repos[0];
  if (!repo) return null;
  const projects = await selectRows<{ org_id: string }>(
    config,
    "projects",
    `id=eq.${repo.project_id}&select=org_id&limit=1`,
  );
  const project = projects[0];
  if (!project) return null;
  return {
    repositoryUuid: repo.id,
    projectId: repo.project_id,
    orgId: project.org_id,
  };
}

async function writeAudit(
  config: AdminConfig,
  lookup: RepoLookup,
  action: string,
  metadata: Record<string, unknown>,
): Promise<void> {
  try {
    await insertRow(config, "audit_logs", {
      org_id: lookup.orgId,
      actor_type: "system",
      actor_id: null,
      action,
      target_type: "repository",
      target_id: lookup.repositoryUuid,
      metadata,
    });
  } catch {
    // Audit failure must never change the response (§9.3: generic 401).
  }
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return unauthorized();

  let config: AdminConfig;
  let ingestJwtSecret: string | undefined;
  try {
    config = adminConfigFromEnv();
    ingestJwtSecret = Deno.env.get("INGEST_JWT_SECRET");
  } catch {
    return unauthorized();
  }
  if (!ingestJwtSecret) return unauthorized();

  const auth = req.headers.get("authorization") ?? "";
  const bearer = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (bearer.length === 0 || bearer.length > 8192) return unauthorized();

  // Decode (unverified) only to learn the kid and a repository hint for
  // auditing. Trust is established solely by verifyRs256Jwt below.
  let headerKid: unknown;
  let repoHint: number | null = null;
  try {
    const [headerSeg = "", payloadSeg = ""] = bearer.split(".");
    headerKid = decodeJwtSegment(headerSeg).kid;
    const rid = decodeJwtSegment(payloadSeg).repository_id;
    if (typeof rid === "number") repoHint = rid;
    else if (typeof rid === "string" && /^[0-9]+$/.test(rid)) {
      repoHint = Number(rid);
    }
  } catch {
    return unauthorized();
  }
  if (typeof headerKid !== "string" || headerKid.length === 0) {
    return unauthorized();
  }

  const fail = async (reason: string): Promise<Response> => {
    if (repoHint !== null) {
      const lookup = await findRepository(config, repoHint).catch(() => null);
      if (lookup) {
        await writeAudit(config, lookup, "oidc.exchange_failed", { reason });
      }
    }
    return unauthorized();
  };

  let jwk: Jwk | null;
  try {
    jwk = await getKey(headerKid);
  } catch {
    return fail("jwks_unavailable");
  }
  if (jwk === null) return fail("unknown_kid");

  const claims = await verifyRs256Jwt(bearer, jwk);
  if (claims === null) return fail("bad_signature");

  const nowSeconds = Math.floor(Date.now() / 1000);
  const validated = validateGitHubClaims(claims, nowSeconds);
  if (validated === null) return fail("claims_invalid");

  const lookup = await findRepository(config, validated.repository_id)
    .catch(() => null);
  if (lookup === null) return fail("repository_not_connected");

  // Replay guard (§9.3 check 12): insert-then-mint. insertRow returns []
  // on a 409 from the replay_key primary key, i.e. this token was already
  // exchanged.
  let replayRows: unknown[];
  try {
    replayRows = await insertRow(config, "oidc_replay", {
      replay_key: validated.replay_key,
      expires_at: new Date(validated.expires_at * 1000).toISOString(),
    });
  } catch {
    return fail("replay_store_unavailable");
  }
  if (replayRows.length === 0) return fail("replay");

  // Per-repository rate limit: 100 exchanges/hour (§9.3 check 12).
  const hourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  let recent: { id: string }[];
  try {
    recent = await selectRows<{ id: string }>(
      config,
      "oidc_token_exchanges",
      `github_repo_id=eq.${validated.repository_id}&created_at=gte.${hourAgo}&select=id`,
    );
  } catch {
    return fail("rate_limit_unavailable");
  }
  if (recent.length >= RATE_LIMIT_PER_HOUR) return fail("rate_limited");

  await insertRow(config, "oidc_token_exchanges", {
    github_repo_id: validated.repository_id,
  }).catch(() => null);

  const token = await mintIngestJwt(
    {
      sub: `github:${validated.repository_id}`,
      aud: "secureflow-ingest",
      iss: "secureflow-ingest-token",
      repository_id: validated.repository_id,
      repository_owner_id: validated.repository_owner_id,
      repository: validated.repository,
      ref: validated.ref,
      ref_type: validated.ref_type,
      event_name: validated.event_name,
      workflow_ref: validated.workflow_ref,
      is_pr: validated.is_pr,
      org_id: lookup.orgId,
      project_id: lookup.projectId,
      repository_uuid: lookup.repositoryUuid,
    },
    ingestJwtSecret,
    nowSeconds,
    INGEST_TTL_SECONDS,
  );

  await writeAudit(config, lookup, "oidc.exchange_succeeded", {
    event_name: validated.event_name,
    ref: validated.ref,
  });

  return new Response(
    JSON.stringify({ access_token: token, expires_in: INGEST_TTL_SECONDS }),
    {
      status: 200,
      headers: {
        "content-type": "application/json",
        "cache-control": "no-store",
      },
    },
  );
});
