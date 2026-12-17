import type { PostgrestError, SupabaseClient } from "@supabase/supabase-js";

import {
  findingRowSchema,
  reasonSchema,
  TRANSITION_TARGETS,
  type Finding,
  type FindingStatus,
} from "../schemas/finding";
import { supabase } from "../supabaseClient";

/**
 * Finding reads and triage transitions (Phase 6).
 *
 * Reads run on the browser client under RLS. Status changes go only through
 * the audited public.transition_finding() RPC; the client mirrors its
 * transition matrix for UX but the RPC is the authority.
 */

export type FindingErrorCode =
  | "not_authenticated"
  | "invalid_input"
  | "query_failed"
  | "invalid_data";

export class FindingQueryError extends Error {
  readonly code: FindingErrorCode;
  constructor(code: FindingErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "FindingQueryError";
    this.code = code;
  }
}

const FINDING_COLUMNS =
  "id, org_id, project_id, scanner_id, rule_id, category, severity, raw_severity, confidence, title, status, first_seen_scan_id, last_seen_scan_id, resolved_at, created_at, updated_at";

function toError(error: PostgrestError, action: string): FindingQueryError {
  const message =
    error.code === "42501"
      ? "You do not have permission to change this finding in this organisation."
      : error.code === "23514"
        ? (error.message.includes("reason")
            ? "Accepting a risk requires a reason."
            : "That finding transition is not valid for its current status.")
        : error.code === "P0002"
          ? "That finding was not found."
          : `Unable to ${action} findings.`;
  return new FindingQueryError("query_failed", message, { cause: error });
}

function invalidData(cause?: unknown): FindingQueryError {
  return new FindingQueryError(
    "invalid_data",
    "The finding data returned by the server was not in the expected shape.",
    { cause },
  );
}

async function requireUser(client: SupabaseClient): Promise<void> {
  const { data, error } = await client.auth.getUser();
  if (error || !data.user) {
    throw new FindingQueryError(
      "not_authenticated",
      "Your session could not be verified. Sign in again.",
      { cause: error ?? undefined },
    );
  }
}

export async function listFindings(
  orgId: string,
  client: SupabaseClient = supabase,
): Promise<Finding[]> {
  await requireUser(client);
  const { data, error } = await client
    .from("findings")
    .select(FINDING_COLUMNS)
    .eq("org_id", orgId)
    .order("severity", { ascending: true })
    .order("created_at", { ascending: true })
    .limit(200);
  if (error) throw toError(error, "load");
  const findings: Finding[] = [];
  for (const row of data ?? []) {
    const parsed = findingRowSchema.safeParse(row);
    if (!parsed.success) throw invalidData(parsed.error);
    findings.push(parsed.data);
  }
  return findings;
}

export async function transitionFinding(
  finding: Pick<Finding, "id" | "status">,
  toStatus: FindingStatus,
  reason: string,
  client: SupabaseClient = supabase,
): Promise<FindingStatus> {
  await requireUser(client);
  if (!TRANSITION_TARGETS[finding.status].includes(toStatus)) {
    throw new FindingQueryError(
      "invalid_input",
      `A finding in "${finding.status}" cannot move to "${toStatus}".`,
    );
  }
  const parsedReason = reasonSchema.safeParse(reason);
  if (!parsedReason.success) {
    throw new FindingQueryError(
      "invalid_input",
      parsedReason.error.issues[0]?.message ?? "That reason is not valid.",
      { cause: parsedReason.error },
    );
  }
  if (toStatus === "accepted" && parsedReason.data === "") {
    throw new FindingQueryError(
      "invalid_input",
      "Accepting a risk requires a reason.",
    );
  }
  const { data, error } = await client.rpc("transition_finding", {
    p_finding: finding.id,
    p_to_status: toStatus,
    p_reason: parsedReason.data === "" ? null : parsedReason.data,
  });
  if (error) throw toError(error, "change");
  if (typeof data !== "string") throw invalidData();
  return data as FindingStatus;
}
