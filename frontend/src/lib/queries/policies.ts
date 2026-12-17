import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "../supabaseClient";
import {
  policyEvaluationRowSchema,
  policyModeSchema,
  policyNameSchema,
  policyRulesSchema,
  securityPolicyRowSchema,
  type PolicyEvaluation,
  type PolicyMode,
  type PolicyRules,
  type SecurityPolicy,
} from "../schemas/policy";

/**
 * Phase 7 policy queries. Reads go through RLS (member SELECT); publishing
 * calls the public.publish_policy RPC (admin+) which audits server-side.
 * The gate itself is evaluated locally by the action — this layer only
 * manages the published versions and reads recorded verdicts.
 */

export type PolicyErrorCode =
  | "not_authenticated"
  | "invalid_input"
  | "query_failed"
  | "invalid_data";

export class PolicyQueryError extends Error {
  readonly code: PolicyErrorCode;
  constructor(code: PolicyErrorCode, message: string) {
    super(message);
    this.name = "PolicyQueryError";
    this.code = code;
  }
}

export const POLICY_COLUMNS =
  "id,org_id,project_id,name,mode,rules,version,created_by,published_at";

export const EVALUATION_COLUMNS =
  "id,org_id,project_id,scan_id,policy_id,mode,verdict,violations,counts,created_by,created_at";

export async function listPolicies(
  orgId: string,
  client: SupabaseClient = supabase,
): Promise<SecurityPolicy[]> {
  const { data, error } = await client
    .from("security_policies")
    .select(POLICY_COLUMNS)
    .eq("org_id", orgId)
    .order("published_at", { ascending: false })
    .limit(100);
  if (error) {
    throw new PolicyQueryError("query_failed", `Could not load policies: ${error.message}`);
  }
  return securityPolicyRowSchema.array().parse(data ?? []);
}

export async function listPolicyEvaluations(
  orgId: string,
  client: SupabaseClient = supabase,
): Promise<PolicyEvaluation[]> {
  const { data, error } = await client
    .from("policy_evaluations")
    .select(EVALUATION_COLUMNS)
    .eq("org_id", orgId)
    .order("created_at", { ascending: false })
    .limit(50);
  if (error) {
    throw new PolicyQueryError("query_failed", `Could not load evaluations: ${error.message}`);
  }
  return policyEvaluationRowSchema.array().parse(data ?? []);
}

export async function publishPolicy(
  input: { orgId: string; projectId: string | null; name: string; mode: PolicyMode; rules: PolicyRules },
  client: SupabaseClient = supabase,
): Promise<string> {
  const name = policyNameSchema.safeParse(input.name);
  const mode = policyModeSchema.safeParse(input.mode);
  const rules = policyRulesSchema.safeParse(input.rules);
  if (!name.success || !mode.success || !rules.success) {
    throw new PolicyQueryError("invalid_input", "Check the policy name, mode and limits.");
  }
  const { data, error } = await client.rpc("publish_policy", {
    p_org: input.orgId,
    p_project: input.projectId,
    p_name: name.data,
    p_mode: mode.data,
    p_rules: rules.data,
  });
  if (error) {
    throw new PolicyQueryError(
      "query_failed",
      error.code === "42501"
        ? "Only organisation admins can publish policies."
        : `Could not publish policy: ${error.message}`,
    );
  }
  return data as string;
}
