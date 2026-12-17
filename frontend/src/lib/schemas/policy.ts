import { z } from "zod";

/** Mirrors public.security_policies / public.policy_evaluations (Phase 7). */

export const POLICY_MODES = ["advisory", "enforcing"] as const;
export type PolicyMode = (typeof POLICY_MODES)[number];

export const policyModeSchema = z.enum(POLICY_MODES);

export const policyNameSchema = z
  .string()
  .trim()
  .min(1, "Name is required")
  .max(120, "Name must be 120 characters or fewer");

export const policyLimitSchema = z
  .number()
  .int("Limit must be a whole number")
  .min(0, "Limit cannot be negative")
  .nullable();

export interface PolicyRules {
  max_critical?: number | null;
  max_high?: number | null;
  max_medium?: number | null;
  max_low?: number | null;
}

export const policyRulesSchema = z.looseObject({
  max_critical: policyLimitSchema.optional(),
  max_high: policyLimitSchema.optional(),
  max_medium: policyLimitSchema.optional(),
  max_low: policyLimitSchema.optional(),
});

export const securityPolicyRowSchema = z.object({
  id: z.string().uuid(),
  org_id: z.string().uuid(),
  project_id: z.string().uuid().nullable(),
  name: z.string(),
  mode: policyModeSchema,
  rules: policyRulesSchema,
  version: z.number().int().min(1),
  created_by: z.string().uuid().nullable(),
  published_at: z.string(),
});
export type SecurityPolicy = z.infer<typeof securityPolicyRowSchema>;

export const POLICY_VERDICTS = ["pass", "fail"] as const;
export type PolicyVerdictValue = (typeof POLICY_VERDICTS)[number];

export const policyEvaluationRowSchema = z.object({
  id: z.string().uuid(),
  org_id: z.string().uuid(),
  project_id: z.string().uuid().nullable(),
  scan_id: z.string().uuid().nullable(),
  policy_id: z.string().uuid().nullable(),
  mode: policyModeSchema,
  verdict: z.enum(POLICY_VERDICTS),
  violations: z.array(z.record(z.string(), z.unknown())),
  counts: z.record(z.string(), z.unknown()),
  created_by: z.string().uuid().nullable(),
  created_at: z.string(),
});
export type PolicyEvaluation = z.infer<typeof policyEvaluationRowSchema>;
