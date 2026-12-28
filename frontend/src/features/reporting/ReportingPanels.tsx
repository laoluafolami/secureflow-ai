import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";

import { listAuditLogs } from "../../lib/queries/audit";
import {
  DASHBOARD_WINDOW,
  findingSeverityTotals,
  listScans,
} from "../../lib/queries/dashboard";
import { listFindings } from "../../lib/queries/findings";
import type { Finding, FindingStatus } from "../../lib/schemas/finding";
import type { ScanRow } from "../../lib/schemas/dashboard";
import { useOrganisation } from "../organisations/OrganisationProvider";
import "./reporting.css";

/**
 * Reporting panels over real rows. Every read runs on the browser client
 * under RLS, so it is scoped to the signed-in user's memberships; no panel
 * invents rows when the organisation has none.
 */

function useOrgId(): string | null {
  const { currentOrgId } = useOrganisation();
  return currentOrgId;
}

function when(value: string | null): string {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString();
}

const SEVERITY_ORDER = ["critical", "high", "medium", "low", "unknown"] as const;

function severityRank(finding: Finding): number {
  const index = (SEVERITY_ORDER as readonly string[]).indexOf(finding.severity);
  return index === -1 ? SEVERITY_ORDER.length : index;
}

const STATUS_LABELS: Record<FindingStatus, string> = {
  open: "Open",
  fixed: "Fixed",
  accepted: "Accepted risk",
  false_positive: "False positive",
  reopened: "Reopened",
};

function ScanSummary({ scans }: { readonly scans: readonly ScanRow[] }) {
  if (scans.length === 0) {
    return (
      <p className="settings-copy">
        No scans ingested yet. Run the SecureFlow action from a GitHub Actions
        workflow to send results here.
      </p>
    );
  }
  return (
    <ul className="sf-reporting-list">
      {scans.map((scan) => (
        <li key={scan.id}>
          <span className="sf-reporting-list__main">
            <code>{scan.commit_sha.slice(0, 7)}</code> {scan.ref}
            {scan.is_pr ? " · pull request" : ""}
          </span>
          <span className="sf-reporting-list__meta">
            <span className={`sf-status sf-status--${scan.status}`}>{scan.status}</span>
            {" · "}
            {scan.findings_received}/{scan.findings_expected} findings ·{" "}
            {when(scan.created_at)}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function DashboardPanel() {
  const orgId = useOrgId();
  const totals = useQuery({
    queryKey: ["findingTotals", orgId],
    queryFn: () => findingSeverityTotals(orgId as string),
    enabled: orgId !== null,
  });
  const scans = useQuery({
    queryKey: ["scans", orgId],
    queryFn: () => listScans(orgId as string, 5),
    enabled: orgId !== null,
  });

  if (orgId === null) return <p className="settings-copy">No active organisation selected.</p>;
  if (totals.isPending) return <p className="settings-copy">Loading posture…</p>;
  if (totals.isError || !totals.data) {
    return <p className="settings-copy">Could not load finding counts.</p>;
  }
  const t = totals.data;
  const stats: Array<[string, number, string]> = [
    ["Open findings", t.open, "open"],
    ["Critical", t.critical, "critical"],
    ["High", t.high, "high"],
    ["Medium", t.medium, "medium"],
    ["Low", t.low, "low"],
    ["Unknown", t.unknown, "unknown"],
  ];
  return (
    <>
      <section className="panel sf-reporting" aria-labelledby="dashboard-panel-title">
        <h2 id="dashboard-panel-title">Live posture</h2>
        <p className="settings-copy">
          Counts over the most recent {DASHBOARD_WINDOW} findings in this
          organisation (window currently holds {t.windowSize}). Data is read
          live from Supabase under row-level security.
        </p>
        <div className="sf-reporting-grid">
          {stats.map(([label, value, tone]) => (
            <div className={`sf-reporting-stat sf-reporting-stat--${tone}`} key={label}>
              <strong>{value}</strong>
              {label}
            </div>
          ))}
        </div>
        <p className="sf-reporting-links">
          <Link to="/findings">Review findings</Link>
          <Link to="/scans">Scan history</Link>
          <Link to="/remediation">Remediation queue</Link>
        </p>
      </section>

      <section className="panel sf-reporting" aria-labelledby="recent-scans-title">
        <h2 id="recent-scans-title">Recent scans</h2>
        {scans.isPending ? (
          <p className="settings-copy">Loading scans…</p>
        ) : scans.isError ? (
          <p className="settings-copy">Could not load scans.</p>
        ) : (
          <ScanSummary scans={scans.data} />
        )}
      </section>
    </>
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
  return (
    <section className="panel sf-reporting" aria-labelledby="scans-panel-title">
      <h2 id="scans-panel-title">Ingested scans</h2>
      <p className="settings-copy">
        The most recent {scans.data.length === 0 ? 25 : scans.data.length} scan
        runs for this organisation, newest first.
      </p>
      <ScanSummary scans={scans.data} />
      {scans.data.length > 0 ? (
        <p className="sf-reporting-footnote">
          A partial scan means some expected scanner results did not arrive.
          Check the CI workflow log for the missing scanner.
        </p>
      ) : null}
    </section>
  );
}

export function RemediationPanel() {
  const orgId = useOrgId();
  const findings = useQuery({
    queryKey: ["findings", orgId, "remediation"],
    queryFn: () => listFindings(orgId as string),
    enabled: orgId !== null,
  });

  if (orgId === null) return <p className="settings-copy">No active organisation selected.</p>;
  if (findings.isPending) return <p className="settings-copy">Loading remediation queue…</p>;
  if (findings.isError) {
    return <p className="settings-copy">Could not load the remediation queue.</p>;
  }

  const all = findings.data;
  const queue = all
    .filter((finding) => finding.status === "open" || finding.status === "reopened")
    .sort((a, b) => severityRank(a) - severityRank(b));
  const counts: Record<FindingStatus, number> = {
    open: 0,
    fixed: 0,
    accepted: 0,
    false_positive: 0,
    reopened: 0,
  };
  for (const finding of all) counts[finding.status] += 1;

  return (
    <section className="panel sf-reporting" aria-labelledby="remediation-panel-title">
      <h2 id="remediation-panel-title">Remediation queue</h2>
      <p className="settings-copy">
        Open and reopened findings awaiting a fix, ordered by severity. Change
        status from Findings; every transition is audited.
      </p>
      <div className="sf-reporting-grid">
        <div className="sf-reporting-stat sf-reporting-stat--open">
          <strong>{queue.length}</strong>Awaiting fix
        </div>
        <div className="sf-reporting-stat">
          <strong>{counts.fixed}</strong>Fixed
        </div>
        <div className="sf-reporting-stat">
          <strong>{counts.accepted}</strong>Accepted risk
        </div>
        <div className="sf-reporting-stat">
          <strong>{counts.false_positive}</strong>False positive
        </div>
      </div>
      {all.length === 0 ? (
        <p className="settings-copy">
          No findings yet. Once a scan is ingested, open findings appear here.
        </p>
      ) : queue.length === 0 ? (
        <p className="settings-copy">Nothing is waiting for a fix. Every finding has been triaged.</p>
      ) : (
        <ul className="sf-reporting-list">
          {queue.map((finding) => (
            <li key={finding.id}>
              <span className="sf-reporting-list__main">
                <span className={`sf-severity sf-severity--${finding.severity}`}>
                  {finding.severity}
                </span>{" "}
                <strong>{finding.rule_id}</strong>
                {finding.title ? ` · ${finding.title}` : ""}
              </span>
              <span className="sf-reporting-list__meta">
                {finding.scanner_id} · {STATUS_LABELS[finding.status]} · first seen{" "}
                {when(finding.created_at)}
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="sf-reporting-links">
        <Link to="/findings">Open Findings to triage</Link>
      </p>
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
      <ul className="sf-reporting-list">
        {logs.data.map((log) => (
          <li key={log.id}>
            <span className="sf-reporting-list__main">
              <code>{log.action}</code> on {log.target_type}
            </span>
            <span className="sf-reporting-list__meta">
              {log.actor_type} · {when(log.created_at)}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
