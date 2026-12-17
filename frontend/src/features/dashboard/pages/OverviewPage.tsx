import { Link } from "react-router-dom";

import { DashboardPanel } from "../../reporting/ReportingPanels";

import {
  IconArrowRight,
  IconHistory,
  IconShield,
  IconTrendDown,
} from "../../../components/icons";
import { ProgressRing, SeverityBar, Sparkline, TrendChart } from "../components/charts";
import { DemoNotice, PageHeader, Panel, PreviewBadge, SeverityBadge, StatTile } from "../components/primitives";
import {
  openFindings,
  postureLabel,
  postureScore,
  previewEvents,
  previewRepositories,
  previewScans,
  previewTrend,
  severityTotals,
} from "../data/previewData";

const EVENT_TONE: Readonly<Record<string, string>> = {
  critical: "critical",
  high: "high",
  medium: "medium",
  low: "low",
  success: "success",
  info: "info",
};

/** Security Overview dashboard — preview data only. */
export function OverviewPage() {
  const totals = severityTotals();
  const open = openFindings.length;
  const score = postureScore();
  const passed = previewScans.filter((scan) => scan.status === "passed").length;
  const trendFirst = previewTrend[0]?.total ?? 0;
  const trendLast = previewTrend.at(-1)?.total ?? 0;
  const trendDelta = trendLast - trendFirst;

  return (
    <>
      <PageHeader
        eyebrow="Security overview"
        title="Posture at a glance"
        description="One workspace for scanner output, repository health and the work that closes the loop. Values below are illustrative until scan ingestion ships."
        aside={
          <div className="page-head__snapshot">
            <PreviewBadge />
            <span>Snapshot · just now</span>
          </div>
        }
      />

      <DashboardPanel />

      <DemoNotice />

      <div className="dash-grid">
        <div className="stat-grid">
          <StatTile
            label="Posture score"
            value={String(score)}
            hint={postureLabel(score)}
            delta="−4 this week"
            deltaTone="down"
          >
            <Sparkline
              values={previewTrend.map((point) => point.total)}
              label="Open findings trending down over fourteen days"
            />
          </StatTile>
          <StatTile
            label="Open findings"
            value={String(open)}
            hint={`${totals.critical} critical · ${totals.high} high`}
            delta="−2 this week"
            deltaTone="down"
          >
            <Sparkline
              values={previewTrend.map((point) => point.high)}
              label="High severity findings over fourteen days"
              tone="danger"
            />
          </StatTile>
          <StatTile
            label="Critical"
            value={String(totals.critical)}
            hint="Across 3 repositories"
            delta="Needs action"
            deltaTone="up"
          >
            <Sparkline
              values={previewTrend.map((point) => point.critical)}
              label="Critical findings over fourteen days"
              tone="danger"
            />
          </StatTile>
          <StatTile
            label="Scans passing"
            value={`${passed} / ${previewScans.length}`}
            hint="Most recent pipeline runs"
            delta="1 running"
            deltaTone="neutral"
          >
            <Sparkline
              values={previewScans.map((scan) => scan.findings)}
              label="Findings per recent scan"
              tone="muted"
            />
          </StatTile>
        </div>

        <Panel
          className="span-8"
          eyebrow="14-day trend"
          title="Open findings"
          meta={
            <span className="trend-meta">
              <IconTrendDown />
              {Math.abs(trendDelta)} fewer since 27 Nov
            </span>
          }
          footer={
            <span className="panel__note">
              Totals combine all open findings. Critical findings are highlighted
              separately because they drive the policy gate.
            </span>
          }
        >
          <TrendChart points={previewTrend} />
        </Panel>

        <Panel
          className="span-4"
          eyebrow="Distribution"
          title="Severity mix"
          meta={`${open} open`}
        >
          <SeverityBar totals={totals} />
          <div className="severity-callout">
            <span className="severity-callout__icon" aria-hidden="true">
              <IconShield />
            </span>
            <div>
              <p>Critical findings block the pull request gate.</p>
              <Link to="/findings?severity=critical" className="text-link">
                Review critical <IconArrowRight />
              </Link>
            </div>
          </div>
        </Panel>

        <Panel
          className="span-7"
          eyebrow="Repositories"
          title="Activity by repository"
          meta={`${previewRepositories.length} connected in preview`}
          action={
            <Link to="/repositories" className="text-link">
              All repositories <IconArrowRight />
            </Link>
          }
        >
          <ul className="repo-activity">
            {previewRepositories.map((repo) => {
              const repoTotal =
                repo.severity.critical + repo.severity.high + repo.severity.medium + repo.severity.low;
              return (
                <li key={repo.id} className="repo-activity__row">
                  <span className={`repo-activity__state repo-activity__state--${repo.scanStatus}`} />
                  <div className="repo-activity__identity">
                    <Link to={`/findings?repo=${repo.name}`}>{repo.name}</Link>
                    <span>
                      {repo.branch} · {repo.language}
                    </span>
                  </div>
                  <div className="repo-activity__bar" aria-hidden="true">
                    {(["critical", "high", "medium", "low"] as const).map((severity) =>
                      repo.severity[severity] > 0 ? (
                        <span
                          key={severity}
                          className={`repo-activity__seg repo-activity__seg--${severity}`}
                          style={{ flexGrow: repo.severity[severity] }}
                        />
                      ) : null,
                    )}
                  </div>
                  <div className="repo-activity__meta">
                    <span>{repoTotal} open</span>
                    <span>{repo.lastScan}</span>
                  </div>
                </li>
              );
            })}
          </ul>
        </Panel>

        <Panel
          className="span-5"
          eyebrow="Latest"
          title="Recent security events"
          meta="Preview feed"
          action={
            <Link to="/scans" className="text-link">
              Scan history <IconArrowRight />
            </Link>
          }
        >
          <ol className="event-feed">
            {previewEvents.map((event) => (
              <li key={event.id} className="event-feed__item">
                <span
                  className={`event-feed__dot event-feed__dot--${EVENT_TONE[event.severity] ?? "info"}`}
                  aria-hidden="true"
                />
                <div className="event-feed__body">
                  <p className="event-feed__title">{event.title}</p>
                  <p className="event-feed__detail">{event.detail}</p>
                </div>
                <span className="event-feed__time">{event.at}</span>
              </li>
            ))}
          </ol>
        </Panel>

        <Panel
          className="span-12"
          eyebrow="Pipeline"
          title="Scan activity"
          meta="Last four runs"
          action={
            <Link to="/scans" className="text-link">
              Open history <IconArrowRight />
            </Link>
          }
        >
          <div className="scan-strip">
            {previewScans.slice(0, 4).map((scan) => (
              <Link to="/scans" key={scan.id} className="scan-strip__item">
                <div className="scan-strip__head">
                  <span className="scan-strip__repo">{scan.repository}</span>
                  <span className={`scan-strip__status scan-strip__status--${scan.status}`}>
                    {scan.status}
                  </span>
                </div>
                <p className="scan-strip__commit">
                  <code>{scan.commit}</code> · {scan.branch}
                </p>
                <div className="scan-strip__foot">
                  <span>{scan.findings} findings</span>
                  <span>{scan.durationSeconds > 0 ? `${scan.durationSeconds}s` : "running"}</span>
                </div>
              </Link>
            ))}
          </div>
        </Panel>

        <Panel className="span-4" eyebrow="Coverage" title="Remediation">
          <div className="remediation-snapshot">
            <ProgressRing value={17} caption="of remediation tasks resolved" />
            <div>
              <p className="remediation-snapshot__figure">1 of 6 tasks resolved</p>
              <p className="remediation-snapshot__detail">
                Two critical tasks are in progress. One is blocked on an
                account-level baseline.
              </p>
              <Link to="/remediation" className="text-link">
                Track remediation <IconArrowRight />
              </Link>
            </div>
          </div>
        </Panel>

        <Panel className="span-8" eyebrow="Scanner coverage" title="Signals in this workspace">
          <ul className="scanner-list">
            {[
              { name: "Gitleaks", role: "Secrets", detail: "Every push and pull request" },
              { name: "Semgrep", role: "SAST", detail: "Application source rules" },
              { name: "Trivy", role: "Dependencies & filesystem", detail: "Lockfiles and images" },
              { name: "Checkov", role: "Infrastructure as code", detail: "Terraform and Kubernetes" },
            ].map((scanner) => (
              <li key={scanner.name} className="scanner-list__item">
                <span className="scanner-list__status" aria-hidden="true" />
                <div>
                  <p className="scanner-list__name">{scanner.name}</p>
                  <p className="scanner-list__role">{scanner.role}</p>
                </div>
                <span className="scanner-list__detail">{scanner.detail}</span>
                <SeverityBadge severity="low" />
              </li>
            ))}
          </ul>
          <p className="panel__note panel__note--inline">
            <IconHistory /> Four scanners are approved for the MVP. Additional
            scanners join through the modular scanner architecture in later phases.
          </p>
        </Panel>
      </div>
    </>
  );
}
