import { useState } from "react";

import { IconChevronDown, IconRemediation } from "../../../components/icons";
import { ProgressRing } from "../components/charts";
import {
  DemoNotice,
  PageHeader,
  SeverityBadge,
  TaskStatusBadge,
} from "../components/primitives";
import { previewTasks, type TaskStatus } from "../data/previewData";

type StatusFilter = TaskStatus | "all";

const FILTERS: readonly { readonly value: StatusFilter; readonly label: string }[] = [
  { value: "all", label: "All" },
  { value: "open", label: "Open" },
  { value: "in_progress", label: "In progress" },
  { value: "blocked", label: "Blocked" },
  { value: "resolved", label: "Resolved" },
];

const STATUS_LABELS: Readonly<Record<TaskStatus, string>> = {
  open: "Open",
  in_progress: "In progress",
  blocked: "Blocked",
  resolved: "Resolved",
};

/**
 * Remediation screen — progress, ownership, recommendations and resolution
 * tracking over the preview task list. Statuses and progress are fixtures, not
 * persisted workflow state.
 */
export function RemediationPage() {
  const [filter, setFilter] = useState<StatusFilter>("all");
  const [expandedId, setExpandedId] = useState<string | null>(previewTasks[0]?.id ?? null);

  const resolved = previewTasks.filter((task) => task.status === "resolved").length;
  const percent = Math.round((resolved / previewTasks.length) * 100);
  const visible =
    filter === "all" ? previewTasks : previewTasks.filter((task) => task.status === filter);
  const owners = Array.from(new Set(previewTasks.map((task) => task.owner)));

  return (
    <>
      <PageHeader
        eyebrow="Remediation"
        title="Closing the loop"
        description="Who owns what, how far each fix has moved, and the next action for every open finding."
        aside={<span className="count-chip count-chip--quiet">{previewTasks.length} tasks</span>}
      />

      <DemoNotice>
        Example remediation tasks. Ownership, due dates and progress are
        illustrative; no assignment or workflow state is persisted.
      </DemoNotice>

      <div className="remediation-overview">
        <section className="panel remediation-progress" aria-label="Remediation progress">
          <ProgressRing value={percent} caption="of remediation tasks resolved" />
          <div className="remediation-progress__body">
            <h2>{resolved} of {previewTasks.length} resolved</h2>
            <p>
              Two critical fixes are moving and one is blocked. Critical work is
              prioritised ahead of new scan output.
            </p>
            <div className="remediation-progress__bars">
              {(["open", "in_progress", "blocked", "resolved"] as const).map((status) => {
                const count = previewTasks.filter((task) => task.status === status).length;
                return (
                  <div key={status} className="status-meter">
                    <span className="status-meter__label">
                      {STATUS_LABELS[status]}
                      <strong>{count}</strong>
                    </span>
                    <span className="status-meter__track" aria-hidden="true">
                      <span
                        className={`status-meter__fill status-meter__fill--${status}`}
                        style={{ width: `${(count / previewTasks.length) * 100}%` }}
                      />
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        <section className="panel owner-panel" aria-label="Ownership">
          <p className="panel__eyebrow">Ownership</p>
          <h2>Load by team</h2>
          <ul className="owner-list">
            {owners.map((owner) => {
              const tasks = previewTasks.filter((task) => task.owner === owner);
              const openTasks = tasks.filter((task) => task.status !== "resolved").length;
              return (
                <li key={owner}>
                  <span className="owner-list__avatar" aria-hidden="true">
                    {owner
                      .split(" ")
                      .map((part) => part[0]?.toUpperCase() ?? "")
                      .join("")}
                  </span>
                  <span className="owner-list__name">{owner}</span>
                  <span className="owner-list__count">{openTasks} open</span>
                </li>
              );
            })}
          </ul>
          <p className="panel__note panel__note--inline">
            <IconRemediation /> Assignment controls arrive with the remediation
            workflow; preview tasks cannot be reassigned.
          </p>
        </section>
      </div>

      <div className="findings-toolbar">
        <div className="filter-chips" role="group" aria-label="Filter remediation tasks by status">
          {FILTERS.map((option) => {
            const count =
              option.value === "all"
                ? previewTasks.length
                : previewTasks.filter((task) => task.status === option.value).length;
            return (
              <button
                key={option.value}
                type="button"
                className={`filter-chip${filter === option.value ? " is-active" : ""}`}
                aria-pressed={filter === option.value}
                onClick={() => setFilter(option.value)}
              >
                {option.label} <span>{count}</span>
              </button>
            );
          })}
        </div>
      </div>

      <ul className="task-list">
        {visible.map((task) => {
          const expanded = expandedId === task.id;
          return (
            <li key={task.id} className={`task${task.status === "resolved" ? " is-resolved" : ""}`}>
              <div className="task__row">
                <SeverityBadge severity={task.severity} />
                <div className="task__main">
                  <p className="task__title">{task.title}</p>
                  <p className="task__meta">
                    <code>{task.findingId}</code> · {task.repository} · {task.owner}
                  </p>
                </div>
                <div className="task__progress" aria-label={`${task.progress}% complete`}>
                  <span className="task__progress-track" aria-hidden="true">
                    <span style={{ width: `${task.progress}%` }} />
                  </span>
                  <span className="task__progress-label">{task.progress}%</span>
                </div>
                <TaskStatusBadge status={task.status} />
                <span className="task__due">{task.due}</span>
                <button
                  type="button"
                  className="task__toggle"
                  aria-expanded={expanded}
                  aria-label={expanded ? "Hide recommendation" : "Show recommendation"}
                  onClick={() => setExpandedId(expanded ? null : task.id)}
                >
                  <IconChevronDown />
                </button>
              </div>
              {expanded ? (
                <div className="task__detail">
                  <p className="task__detail-label">Recommendation</p>
                  <p>{task.recommendation}</p>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>

      {visible.length === 0 ? (
        <div className="panel">
          <div className="empty-inline">
            <div>
              <h2>No tasks with this status</h2>
              <p>Switch the filter to see the rest of the remediation queue.</p>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
