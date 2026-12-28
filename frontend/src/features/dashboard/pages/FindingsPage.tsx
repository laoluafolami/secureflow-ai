import { AiAssistantPanel } from "../../assistant/AiAssistantPanel";
import { FindingsPanel } from "../../findings/FindingsPanel";
import { PageHeader } from "../components/primitives";

/** Security findings with audited triage and the AI assistant. */
export function FindingsPage() {
  return (
    <>
      <PageHeader
        eyebrow="Findings"
        title="Security findings"
        description="Normalised findings from ingested scanner results. Triage changes are audited; accepting a risk requires a reason."
      />
      <FindingsPanel />
      <AiAssistantPanel />
    </>
  );
}
