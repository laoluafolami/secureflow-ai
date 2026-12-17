import type { SupabaseClient } from "@supabase/supabase-js";

import { scanRowSchema, type ScanRow } from "../schemas/dashboard";
import { supabase } from "../supabaseClient";

const SEVERITIES = ["critical", "high", "medium", "low", "unknown"] as const;
type Severity = (typeof SEVERITIES)[number];
function isSeverity(value: unknown): value is Severity {
  return typeof value === "string" && (SEVERITIES as readonly string[]).includes(value);
}

/**
 * Dashboard reporting reads (Phase 8). Counts are computed over a bounded
 * window of the organisation's findings under RLS; the panel labels the
 * window so numbers are never presented as unbounded totals.
 */

export const DASHBOARD_WINDOW = 1000;

const SCAN_COLUMNS =
  "id, org_id, project_id, repository_id, external_id, commit_sha, ref, event, is_pr, status, findings_expected, findings_received, started_at, completed_at, created_at";

export class DashboardQueryError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "DashboardQueryError";
    this.code = code;
  }
}

export async function listScans(
  orgId: string,
  limit = 25,
  client: SupabaseClient = supabase,
): Promise<ScanRow[]> {
  const { data, error } = await client
    .from("scans")
    .select(SCAN_COLUMNS)
    .eq("org_id", orgId)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw new DashboardQueryError("query_failed", error.message);
  const parsed = scanRowSchema.array().safeParse(data ?? []);
  if (!parsed.success) {
    throw new DashboardQueryError("invalid_row", "Scan rows failed validation.");
  }
  return parsed.data;
}

export interface SeverityTotals {
  critical: number;
  high: number;
  medium: number;
  low: number;
  unknown: number;
  open: number;
  windowSize: number;
}

export async function findingSeverityTotals(
  orgId: string,
  client: SupabaseClient = supabase,
): Promise<SeverityTotals> {
  const { data, error } = await client
    .from("findings")
    .select("severity, status")
    .eq("org_id", orgId)
    .limit(DASHBOARD_WINDOW);
  if (error) throw new DashboardQueryError("query_failed", error.message);
  const totals: SeverityTotals = {
    critical: 0,
    high: 0,
    medium: 0,
    low: 0,
    unknown: 0,
    open: 0,
    windowSize: 0,
  };
  for (const row of data ?? []) {
    if (isSeverity(row.severity)) totals[row.severity] += 1;
    if (row.status === "open" || row.status === "reopened") totals.open += 1;
    totals.windowSize += 1;
  }
  return totals;
}
