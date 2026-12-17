import { z } from "zod";

/**
 * Zod schema for the `findings` table (Phase 5/6). Mirrors the database
 * checks; the database remains the security boundary.
 */

export const FINDING_STATUSES = [
  "open",
  "fixed",
  "accepted",
  "false_positive",
  "reopened",
] as const;
export const findingStatusSchema = z.enum(FINDING_STATUSES);
export type FindingStatus = z.infer<typeof findingStatusSchema>;

export const findingRowSchema = z.object({
  id: z.uuid(),
  org_id: z.uuid(),
  project_id: z.uuid(),
  scanner_id: z.enum(["gitleaks", "semgrep", "trivy", "checkov"]),
  rule_id: z.string().min(1),
  category: z.string().min(1),
  severity: z.enum(["critical", "high", "medium", "low", "unknown"]),
  raw_severity: z.string().nullable(),
  confidence: z.string().nullable(),
  title: z.string().nullable(),
  status: findingStatusSchema,
  first_seen_scan_id: z.uuid(),
  last_seen_scan_id: z.uuid(),
  resolved_at: z.string().nullable(),
  created_at: z.string(),
  updated_at: z.string(),
});

export type Finding = z.infer<typeof findingRowSchema>;

/**
 * Human transition targets per current status. Mirrors the
 * public.transition_finding() matrix exactly; the RPC re-validates.
 */
export const TRANSITION_TARGETS: Record<FindingStatus, FindingStatus[]> = {
  open: ["accepted", "false_positive", "fixed"],
  reopened: ["accepted", "false_positive", "fixed"],
  accepted: ["open", "false_positive"],
  false_positive: ["open", "accepted"],
  fixed: ["reopened"],
};

export const REASON_MAX_LENGTH = 1000;
export const reasonSchema = z
  .string()
  .trim()
  .max(REASON_MAX_LENGTH, "Reason must be at most 1000 characters.");
