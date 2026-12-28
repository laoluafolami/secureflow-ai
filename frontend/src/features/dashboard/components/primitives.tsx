import type { ReactNode } from "react";

/** Shared dashboard layout primitives over the existing design tokens. */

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

export function StatTile({
  label,
  value,
  hint,
  tone = "neutral",
}: {
  readonly label: string;
  readonly value: string;
  readonly hint?: string;
  readonly tone?: "neutral" | "critical" | "high" | "medium" | "low";
}) {
  return (
    <article className={`stat-tile stat-tile--${tone}`}>
      <div className="stat-tile__head">
        <p className="stat-tile__label">{label}</p>
      </div>
      <p className="stat-tile__value">{value}</p>
      {hint ? <p className="stat-tile__hint">{hint}</p> : null}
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
