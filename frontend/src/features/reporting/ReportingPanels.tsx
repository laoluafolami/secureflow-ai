import { useQuery } from "@tanstack/react-query";

import { listAuditLogs } from "../../lib/queries/audit";
import {
  DASHBOARD_WINDOW,
  findingSeverityTotals,
  listScans,
} from "../../lib/queries/dashboard";
import { useOrganisation } from "../organisations/OrganisationProvider";
import "./reporting.css";

/**
 * Phase 8 reporting panels over real rows: severity posture on the overview,
 * the organisation's scan runs, and the audit-log viewer. RLS scopes every
 * read to the signed-in user's memberships.
 */

function useOrgId(): string | null {
  const { currentOrgId } = useOrganisation();
  return currentOrgId;
}

export function DashboardPanel() {
  const orgId = useOrgId();
  const totals = useQuery({
    queryKey: ["findingTotals", orgId],
    queryFn: () => findingSeverityTotals(orgId as string),
    enabled: orgId !== null,
  });

  if (orgId === null) return <p className="settings-copy">No active organisation selected.</p>;
  if (totals.isPending) return <p className="settings-copy">Loading posture…</p>;
  if (totals.isError || !totals.data) {
    return <p className="settings-copy">Could not load finding counts.</p>;
  }
  const t = totals.data;
  const stats: Array<[string, number]> = [
    ["Open findings", t.open],
    ["Critical", t.critical],
    ["High", t.high],
    ["Medium", t.medium],
    ["Low", t.low],
    ["Unknown", t.unknown],
  ];
  return (
    <section className="panel sf-reporting" aria-labelledby="dashboard-panel-title">
      <h2 id="dashboard-panel-title">Live posture</h2>
      <p className="settings-copy">
        Counts over the most recent {DASHBOARD_WINDOW} findings in this organisation
        (window currently holds {t.windowSize}).
      </p>
      <div className="sf-reporting-grid">
        {stats.map(([label, value]) => (
          <div className="sf-reporting-stat" key={label}>
            <strong>{value}</strong>
            {label}
          </div>
        ))}
      </div>
    </section>
  );
}

export function ScansPanel() {
  const orgId = useOrgId();
  const scans = useQuery({
    queryKey: ["scans", orgId],
    queryFn: () => listScans(orgId as string),
    enabled: orgId !== null,
  });

  if (orgId === null) return <p className="settings-copy">No active organisation selected.</p>;
  if (scans.isPending) return <p className="settings-copy">Loading scans…</p>;
  if (scans.isError) return <p className="settings-copy">Could not load scans.</p>;
  if (scans.data.length === 0) {
    return (
      <section className="panel sf-reporting" aria-labelledby="scans-panel-title">
        <h2 id="scans-panel-title">Ingested scans</h2>
        <p className="settings-copy">No scans ingested yet. Run the SecureFlow action in CI.</p>
      </section>
    );
  }
  return (
    <section className="panel sf-reporting" aria-labelledby="scans-panel-title">
      <h2 id="scans-panel-title">Ingested scans</h2>
      <ul>
        {scans.data.map((scan) => (
          <li key={scan.id}>
            <code>{scan.commit_sha.slice(0, 7)}</code> {scan.ref} · {scan.status} ·{" "}
            {scan.findings_received}/{scan.findings_expected} findings ·{" "}
            {new Date(scan.created_at).toLocaleString()}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function AuditPanel() {
  const orgId = useOrgId();
  const logs = useQuery({
    queryKey: ["auditLogs", orgId],
    queryFn: () => listAuditLogs(orgId as string),
    enabled: orgId !== null,
  });

  if (orgId === null) return <p className="settings-copy">No active organisation selected.</p>;
  if (logs.isPending) return <p className="settings-copy">Loading audit log…</p>;
  if (logs.isError) return <p className="settings-copy">Could not load the audit log.</p>;
  if (logs.data.length === 0) {
    return (
      <section className="panel sf-reporting" aria-labelledby="audit-panel-title">
        <h2 id="audit-panel-title">Audit log</h2>
        <p className="settings-copy">No audit events recorded yet.</p>
      </section>
    );
  }
  return (
    <section className="panel sf-reporting" aria-labelledby="audit-panel-title">
      <h2 id="audit-panel-title">Audit log</h2>
      <ul>
        {logs.data.map((log) => (
          <li key={log.id}>
            <code>{log.action}</code> on {log.target_type} · {log.actor_type} ·{" "}
            {new Date(log.created_at).toLocaleString()}
          </li>
        ))}
      </ul>
    </section>
  );
}
