import { DashboardPanel } from "../../reporting/ReportingPanels";
import { PageHeader } from "../components/primitives";

/** Security overview over live, RLS-scoped findings and scans. */
export function OverviewPage() {
  return (
    <>
      <PageHeader
        eyebrow="Security overview"
        title="Posture at a glance"
        description="Live findings and scan runs for the active organisation. Every number is read from Supabase under row-level security."
      />
      <DashboardPanel />
    </>
  );
}
