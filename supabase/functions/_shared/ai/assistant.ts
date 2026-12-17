/**
 * AI security assistant core (Phase 9, AGENTS.md §9): explanations and fix
 * guidance for a finding, produced with the caller's identity only. When no
 * model provider is configured, a deterministic local explanation is returned
 * instead of calling out — the assistant never invents a provider call.
 */

export interface AssistFinding {
  id: string;
  scanner_id: string;
  rule_id: string;
  category: string;
  severity: string;
  status: string;
  title: string | null;
}

export type AssistMode = "local" | "provider";

export interface AssistConfig {
  apiKey: string | null;
  baseUrl: string | null;
  model: string;
}

export function assistConfigFromEnv(env: {
  get(name: string): string | undefined;
}): AssistConfig {
  const apiKey = env.get("AI_API_KEY")?.trim() ?? "";
  const baseUrl = (env.get("AI_BASE_URL")?.trim() ?? "").replace(/\/$/, "");
  const model = env.get("AI_MODEL")?.trim() || "gpt-4o-mini";
  return {
    apiKey: apiKey.length > 0 ? apiKey : null,
    baseUrl: baseUrl.length > 0 ? baseUrl : null,
    model,
  };
}

const CATEGORY_GUIDANCE: Record<string, string> = {
  secret:
    "Rotate the exposed credential, remove it from history, and load secrets from the environment or a vault.",
  dependency:
    "Upgrade or pin the affected dependency to a fixed version, then re-run the scan to confirm.",
  sast:
    "Review the flagged code path, apply the rule's remediation, and add a regression test.",
  iac:
    "Apply the provider's recommended secure default for this resource and re-scan the manifest.",
  container:
    "Rebuild from a patched base image and remove unnecessary packages/users from the image.",
};

export function buildLocalAnswer(
  finding: AssistFinding,
  question: string,
): string {
  const guidance = CATEGORY_GUIDANCE[finding.category] ??
    "Open the rule documentation for this check, apply the fix, and re-run the scan to verify.";
  const title = finding.title ?? finding.rule_id;
  return [
    `Finding ${finding.rule_id} (${finding.severity}, status ${finding.status}) from ${finding.scanner_id}: ${title}.`,
    `Category: ${finding.category}. Suggested remediation: ${guidance}`,
    question.trim().length > 0
      ? `Your question was noted ("${
        question.trim().slice(0, 200)
      }"); the guidance above is the deterministic local answer because no AI provider is configured for this workspace.`
      : "Ask a follow-up question for more detail once a provider is configured.",
  ].join("\n");
}

export function buildProviderMessages(
  finding: AssistFinding,
  question: string,
): Array<{ role: string; content: string }> {
  return [
    {
      role: "system",
      content:
        "You are a security engineer explaining one scanner finding to a developer. Be concise, give concrete remediation steps, and never claim to have changed code.",
    },
    {
      role: "user",
      content: JSON.stringify({ finding, question: question.slice(0, 2000) }),
    },
  ];
}
