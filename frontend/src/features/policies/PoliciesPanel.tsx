import { useEffect, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useOrganisation } from "../organisations/OrganisationProvider";
import {
  listPolicies,
  listPolicyEvaluations,
  publishPolicy,
  PolicyQueryError,
} from "../../lib/queries/policies";
import type { PolicyMode, PolicyRules } from "../../lib/schemas/policy";

const LIMIT_FIELDS = [
  ["max_critical", "Max critical"],
  ["max_high", "Max high"],
  ["max_medium", "Max medium"],
  ["max_low", "Max low"],
] as const;

function canPublish(role: string | undefined): boolean {
  return role === "owner" || role === "admin";
}

export function PoliciesPanel() {
  const { currentOrgId, currentMembership } = useOrganisation();
  const queryClient = useQueryClient();
  const [name, setName] = useState("default-gate");
  const [mode, setMode] = useState<PolicyMode>("advisory");
  const [limits, setLimits] = useState<Record<string, string>>({});

  const policiesQuery = useQuery({
    queryKey: ["securityPolicies", currentOrgId],
    queryFn: () => listPolicies(currentOrgId ?? ""),
    enabled: Boolean(currentOrgId),
  });
  const evaluationsQuery = useQuery({
    queryKey: ["policyEvaluations", currentOrgId],
    queryFn: () => listPolicyEvaluations(currentOrgId ?? ""),
    enabled: Boolean(currentOrgId),
  });

  const publishMutation = useMutation({
    mutationFn: () => {
      const rules: PolicyRules = {};
      for (const [field] of LIMIT_FIELDS) {
        const raw = limits[field]?.trim();
        if (raw !== undefined && raw !== "") {
          const value = Number(raw);
          if (Number.isInteger(value) && value >= 0) rules[field] = value;
        }
      }
      return publishPolicy({ orgId: currentOrgId ?? "", projectId: null, name, mode, rules });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["securityPolicies", currentOrgId] });
    },
  });

  useEffect(() => {
    if (publishMutation.isError && publishMutation.error instanceof PolicyQueryError) {
      // Surfaced inline below; nothing else to do.
    }
  }, [publishMutation.isError, publishMutation.error]);

  if (!currentOrgId) {
    return <p>Select an organisation to manage security policies.</p>;
  }

  const onSubmit = (event: FormEvent): void => {
    event.preventDefault();
    publishMutation.mutate();
  };

  const policies = policiesQuery.data ?? [];
  const evaluations = evaluationsQuery.data ?? [];
  const denied = publishMutation.isError && publishMutation.error instanceof PolicyQueryError
    ? publishMutation.error.message
    : null;

  return (
    <section aria-label="Security policies">
      <h2>Security policies &amp; CI gates</h2>
      <p>
        The gate runs locally in your workflow and survives platform outages. Advisory
        mode never blocks; enforcing mode fails the pipeline with exit code 1.
      </p>

      {canPublish(currentMembership?.role) ? (
        <form onSubmit={onSubmit}>
          <label>
            Name
            <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} />
          </label>
          <label>
            Mode
            <select value={mode} onChange={(e) => setMode(e.target.value as PolicyMode)}>
              <option value="advisory">Advisory</option>
              <option value="enforcing">Enforcing</option>
            </select>
          </label>
          {LIMIT_FIELDS.map(([field, label]) => (
            <label key={field}>
              {label}
              <input
                inputMode="numeric"
                placeholder="unlimited"
                value={limits[field] ?? ""}
                onChange={(e) => setLimits({ ...limits, [field]: e.target.value })}
              />
            </label>
          ))}
          <button type="submit" disabled={publishMutation.isPending}>
            {publishMutation.isPending ? "Publishing…" : "Publish policy"}
          </button>
          {denied ? <p role="alert">{denied}</p> : null}
        </form>
      ) : (
        <p>Only organisation admins can publish policies. You can view them below.</p>
      )}

      {policiesQuery.isPending ? <p>Loading policies…</p> : null}
      {policiesQuery.isError ? <p role="alert">Could not load policies.</p> : null}
      {policies.length > 0 ? (
        <ul>
          {policies.map((policy) => (
            <li key={policy.id}>
              <strong>{policy.name}</strong> v{policy.version} — {policy.mode} —{" "}
              {new Date(policy.published_at).toLocaleString()}
            </li>
          ))}
        </ul>
      ) : null}

      <h3>Recent gate verdicts</h3>
      {evaluations.length === 0 ? (
        <p>No recorded evaluations yet.</p>
      ) : (
        <ul>
          {evaluations.map((evaluation) => (
            <li key={evaluation.id}>
              <strong>{evaluation.verdict}</strong> ({evaluation.mode}) —{" "}
              {new Date(evaluation.created_at).toLocaleString()}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
