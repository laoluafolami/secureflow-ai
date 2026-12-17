/** Minimal PostgREST helper for Edge Functions, using the service role key.
 *  Env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY. */

export interface AdminConfig {
  url: string;
  serviceKey: string;
}

export function adminConfigFromEnv(): AdminConfig {
  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) throw new Error("Supabase admin env not configured");
  return { url: url.replace(/\/$/, ""), serviceKey };
}

function headers(
  config: AdminConfig,
  extra?: Record<string, string>,
): HeadersInit {
  return {
    apikey: config.serviceKey,
    Authorization: `Bearer ${config.serviceKey}`,
    "Content-Type": "application/json",
    ...extra,
  };
}

/** GET rows from a public table. `query` is a PostgREST query string. */
export async function selectRows<T>(
  config: AdminConfig,
  table: string,
  query: string,
): Promise<T[]> {
  const res = await fetch(`${config.url}/rest/v1/${table}?${query}`, {
    headers: headers(config),
  });
  if (!res.ok) throw new Error(`select ${table} failed: ${res.status}`);
  return (await res.json()) as T[];
}

/** Upsert rows (merge-duplicates). Returns the written rows. */
export async function upsertRows<T>(
  config: AdminConfig,
  table: string,
  rows: unknown[],
  onConflict: string,
): Promise<T[]> {
  const res = await fetch(
    `${config.url}/rest/v1/${table}?on_conflict=${onConflict}`,
    {
      method: "POST",
      headers: headers(config, {
        Prefer: "resolution=merge-duplicates,return=representation",
      }),
      body: JSON.stringify(rows),
    },
  );
  if (!res.ok) throw new Error(`upsert ${table} failed: ${res.status}`);
  return (await res.json()) as T[];
}

/** Insert one row; returns representation (empty array on 409 conflict). */
export async function insertRow<T>(
  config: AdminConfig,
  table: string,
  row: unknown,
): Promise<T[]> {
  const res = await fetch(`${config.url}/rest/v1/${table}`, {
    method: "POST",
    headers: headers(config, { Prefer: "return=representation" }),
    body: JSON.stringify(row),
  });
  if (res.status === 409) return [];
  if (!res.ok) throw new Error(`insert ${table} failed: ${res.status}`);
  return (await res.json()) as T[];
}

/** PATCH rows matching a PostgREST filter; returns updated rows. */
export async function patchRows<T>(
  config: AdminConfig,
  table: string,
  query: string,
  patch: unknown,
): Promise<T[]> {
  const res = await fetch(`${config.url}/rest/v1/${table}?${query}`, {
    method: "PATCH",
    headers: headers(config, { Prefer: "return=representation" }),
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw new Error(`patch ${table} failed: ${res.status}`);
  return (await res.json()) as T[];
}

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}
