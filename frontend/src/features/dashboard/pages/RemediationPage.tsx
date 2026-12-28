import { RemediationPanel } from "../../reporting/ReportingPanels";
import { PageHeader } from "../components/primitives";

/** Remediation queue over live findings awaiting a fix. */
export function RemediationPage() {
  return (
    <>
      <PageHeader
        eyebrow="Remediation"
        title="Closing the loop"
        description="Open and reopened findings ordered by severity, with the triage totals behind them. Status changes happen in Findings and are audited."
      />
      <RemediationPanel />
    </>
  );
}
