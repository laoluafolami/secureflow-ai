import type { ReactNode } from "react";

import type { FindingStatus, ScanStatus, Severity, TaskStatus } from "../data/previewData";
import { severityLabels } from "../data/previewData";

/**
 * Shared dashboard primitives.
 *
 * These compose the T6 token system rather than inventing a second one, and they
 * keep the preview-data disclosure in one place so no screen can quietly look
 * like it is showing live scan results.
 */

export function PreviewBadge({ children = "Preview data" }: { readonly children?: string }) {
  return <span className="preview-badge">{children}</span>;
}

export function DemoNotice({ children }: { readonly children?: ReactNode }) {
  return (
    <div className="demo-notice" role="note">
      <PreviewBadge />
      <p>
        {children ??
          "Illustrative data. No GitHub installation is connected and scan ingestion is not part of Phase 1, so these repositories, scans and findings are examples."}
      </p>
    </div>
  );
}

export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
  aside,
}: {
  readonly eyebrow: string;
  readonly title: string;
  readonly description: string;
  readonly actions?: ReactNode;
  readonly aside?: ReactNode;
}) {
  return (
    <header className="page-head">
      <div className="page-head__text">
        <p className="page-head__eyebrow">{eyebrow}</p>
        <h1>{title}</h1>
        <p className="page-head__description">{description}</p>
      </div>
      {actions ? <div className="page-head__actions">{actions}</div> : null}
      {aside ? <div className="page-head__aside">{aside}</div> : null}
    </header>
  );
}

export function SeverityBadge({ severity }: { readonly severity: Severity }) {
  return (
    <span className={`severity-badge severity-badge--${severity}`}>
      <span className="severity-badge__dot" aria-hidden="true" />
      {severityLabels[severity]}
    </span>
  );
}

const FINDING_STATUS_LABELS: Readonly<Record<FindingStatus, string>> = {
  open: "Open",
  acknowledged: "Acknowledged",
  resolved: "Resolved",
};

export function FindingStatusBadge({ status }: { readonly status: FindingStatus }) {
  return <span className={`status-pill status-pill--${status}`}>{FINDING_STATUS_LABELS[status]}</span>;
}

const SCAN_STATUS_LABELS: Readonly<Record<ScanStatus, string>> = {
  passed: "Passed",
  failed: "Failed",
  running: "Running",
  queued: "Queued",
};

export function ScanStatusBadge({ status }: { readonly status: ScanStatus }) {
  return (
    <span className={`scan-status scan-status--${status}`}>
      <span className="scan-status__dot" aria-hidden="true" />
      {SCAN_STATUS_LABELS[status]}
    </span>
  );
}

const TASK_STATUS_LABELS: Readonly<Record<TaskStatus, string>> = {
  in_progress: "In progress",
  open: "Open",
  blocked: "Blocked",
  resolved: "Resolved",
};

export function TaskStatusBadge({ status }: { readonly status: TaskStatus }) {
  return <span className={`task-status task-status--${status}`}>{TASK_STATUS_LABELS[status]}</span>;
}

export function StatTile({
  label,
  value,
  hint,
  delta,
  deltaTone = "neutral",
  children,
}: {
  readonly label: string;
  readonly value: string;
  readonly hint?: string;
  readonly delta?: string;
  readonly deltaTone?: "up" | "down" | "neutral";
  readonly children?: ReactNode;
}) {
  return (
    <article className="stat-tile">
      <div className="stat-tile__head">
        <p className="stat-tile__label">{label}</p>
        {delta ? (
          <span className={`stat-tile__delta stat-tile__delta--${deltaTone}`}>{delta}</span>
        ) : null}
      </div>
      <p className="stat-tile__value">{value}</p>
      {hint ? <p className="stat-tile__hint">{hint}</p> : null}
      {children ? <div className="stat-tile__spark">{children}</div> : null}
    </article>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  readonly icon: ReactNode;
  readonly title: string;
  readonly description: string;
  readonly action?: ReactNode;
}) {
  return (
    <div className="empty-state">
      <span className="empty-state__icon" aria-hidden="true">
        {icon}
      </span>
      <h2>{title}</h2>
      <p>{description}</p>
      {action ? <div className="empty-state__action">{action}</div> : null}
    </div>
  );
}

export function Panel({
  title,
  eyebrow,
  meta,
  action,
  className,
  children,
  footer,
}: {
  readonly title: string;
  readonly eyebrow?: string;
  readonly meta?: ReactNode;
  readonly action?: ReactNode;
  readonly className?: string;
  readonly children: ReactNode;
  readonly footer?: ReactNode;
}) {
  return (
    <section className={["panel", className ?? ""].filter(Boolean).join(" ")}>
      <header className="panel__head">
        <div className="panel__titles">
          {eyebrow ? <p className="panel__eyebrow">{eyebrow}</p> : null}
          <h2>{title}</h2>
        </div>
        {meta ? <p className="panel__meta">{meta}</p> : null}
        {action ? <div className="panel__action">{action}</div> : null}
      </header>
      <div className="panel__body">{children}</div>
      {footer ? <footer className="panel__foot">{footer}</footer> : null}
    </section>
  );
}

export function MetricRow({
  label,
  value,
  tone,
}: {
  readonly label: string;
  readonly value: string;
  readonly tone?: "accent" | "danger" | "muted";
}) {
  return (
    <div className="metric-row">
      <span className="metric-row__label">{label}</span>
      <span className={`metric-row__value${tone ? ` metric-row__value--${tone}` : ""}`}>
        {value}
      </span>
    </div>
  );
}
