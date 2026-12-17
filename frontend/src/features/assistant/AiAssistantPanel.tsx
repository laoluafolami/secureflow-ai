import { useState, type FormEvent } from "react";

import { askAssistant } from "../../lib/queries/ai";
import { useOrganisation } from "../organisations/OrganisationProvider";

/**
 * AI security assistant (Phase 9): ask about one finding by id. The Edge
 * Function reads the finding with the caller's JWT under RLS; without a
 * configured provider it returns a deterministic local explanation.
 */
export function AiAssistantPanel() {
  const { currentOrgId } = useOrganisation();
  const [findingId, setFindingId] = useState("");
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (currentOrgId === null) return;
    setBusy(true);
    setError(null);
    setAnswer(null);
    try {
      const result = await askAssistant({
        orgId: currentOrgId,
        findingId: findingId.trim(),
        question,
      });
      setAnswer(result.answer);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Assistant request failed.");
    } finally {
      setBusy(false);
    }
  }

  if (currentOrgId === null) {
    return <p className="settings-copy">No active organisation selected.</p>;
  }
  return (
    <section className="panel" aria-labelledby="ai-assistant-title">
      <h2 id="ai-assistant-title">AI security assistant</h2>
      <p className="settings-copy">
        Explain a finding and get remediation guidance. Runs with your identity; findings outside
        your organisation are not visible to it.
      </p>
      <form onSubmit={onSubmit}>
        <label>
          Finding ID{" "}
          <input
            value={findingId}
            onChange={(e) => setFindingId(e.target.value)}
            required
            placeholder="11111111-1111-4111-8111-111111111111"
          />
        </label>{" "}
        <label>
          Question{" "}
          <input
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            maxLength={2000}
            placeholder="How do I fix this?"
          />
        </label>{" "}
        <button type="submit" disabled={busy}>
          {busy ? "Asking…" : "Ask"}
        </button>
      </form>
      {error !== null ? <p className="settings-copy">{error}</p> : null}
      {answer !== null ? <pre>{answer}</pre> : null}
    </section>
  );
}
