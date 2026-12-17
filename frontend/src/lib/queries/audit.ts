import type { SupabaseClient } from "@supabase/supabase-js";

import { auditLogRowSchema, type AuditLogRow } from "../schemas/dashboard";
import { supabase } from "../supabaseClient";

/** Audit-log viewer reads (Phase 8). Append-only table; RLS gives members read access to their org. */

export class AuditQueryError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "AuditQueryError";
    this.code = code;
  }
}

const AUDIT_COLUMNS = "id, org_id, actor_type, actor_id, action, target_type, target_id, metadata, created_at";

export async function listAuditLogs(
  orgId: string,
  limit = 50,
  client: SupabaseClient = supabase,
): Promise<AuditLogRow[]> {
  const { data, error } = await client
    .from("audit_logs")
    .select(AUDIT_COLUMNS)
    .eq("org_id", orgId)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw new AuditQueryError("query_failed", error.message);
  const parsed = auditLogRowSchema.array().safeParse(data ?? []);
  if (!parsed.success) {
    throw new AuditQueryError("invalid_row", "Audit rows failed validation.");
  }
  return parsed.data;
}
