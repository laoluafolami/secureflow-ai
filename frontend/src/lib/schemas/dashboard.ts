import { z } from "zod";

/** Mirrors public.scans (Phase 5) and public.audit_logs (Phase 2). */

export const scanStatusSchema = z.enum(["ingesting", "complete", "partial"]);
export type ScanStatus = z.infer<typeof scanStatusSchema>;

export const scanRowSchema = z.object({
  id: z.string().uuid(),
  org_id: z.string().uuid(),
  project_id: z.string().uuid(),
  repository_id: z.string().uuid(),
  external_id: z.string(),
  commit_sha: z.string(),
  ref: z.string(),
  event: z.string(),
  is_pr: z.boolean(),
  status: scanStatusSchema,
  findings_expected: z.number().int().min(0),
  findings_received: z.number().int().min(0),
  started_at: z.string().nullable(),
  completed_at: z.string().nullable(),
  created_at: z.string(),
});
export type ScanRow = z.infer<typeof scanRowSchema>;

export const auditLogRowSchema = z.object({
  id: z.string().uuid(),
  org_id: z.string().uuid(),
  actor_type: z.enum(["user", "system", "service_role"]),
  actor_id: z.string().uuid().nullable(),
  action: z.string(),
  target_type: z.string(),
  target_id: z.string().uuid().nullable(),
  metadata: z.record(z.string(), z.unknown()),
  created_at: z.string(),
});
export type AuditLogRow = z.infer<typeof auditLogRowSchema>;
