import { ScansPanel } from "../../reporting/ReportingPanels";
import { PageHeader } from "../components/primitives";

/** Scan history over ingested scan rows. */
export function ScansPage() {
  return (
    <>
      <PageHeader
        eyebrow="Scan history"
        title="Pipeline timeline"
        description="Every scan batch the SecureFlow action has sent to this organisation, newest first, with the number of scanner results received."
      />
      <ScansPanel />
    </>
  );
}
