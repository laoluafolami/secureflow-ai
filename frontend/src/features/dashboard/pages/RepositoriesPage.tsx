import { useState } from "react";
import { Link } from "react-router-dom";

import { Button } from "../../../components/Button";
import { IconArrowRight, IconRepository, IconShield } from "../../../components/icons";
import {
  DemoNotice,
  EmptyState,
  PageHeader,
  PreviewBadge,
  ScanStatusBadge,
} from "../components/primitives";
import { previewRepositories, severityLabels, type Severity } from "../data/previewData";
import { ProjectsPanel } from "../../../features/projects/ProjectsPanel";

type DataMode = "preview" | "empty";

/**
 * Repositories screen — preview mode and the honest empty state.
 *
 * No GitHub installation exists in Phase 1, so the default empty state is a
 * first-class view rather than a dead end, and example repositories are clearly
 * marked. Repository management controls are present but disabled with an
 * explanation instead of pretending to run a scan.
 */
export function RepositoriesPage() {
  const [mode, setMode] = useState<DataMode>("preview");

  return (
    <>
      <PageHeader
        eyebrow="Repositories"
        title="Connected code"
        description="Repository coverage, branch tracking and the latest scanner result for each project."
        aside={<PreviewBadge />}
      />

      <ProjectsPanel />

      <div className="repo-toolbar">
        <div className="segmented" role="group" aria-label="Repository data mode">
          <button
            type="button"
            className={`segmented__option${mode === "preview" ? " is-active" : ""}`}
            aria-pressed={mode === "preview"}
            onClick={() => setMode("preview")}
          >
            Example repositories
          </button>
          <button
            type="button"
            className={`segmented__option${mode === "empty" ? " is-active" : ""}`}
            aria-pressed={mode === "empty"}
            onClick={() => setMode("empty")}
          >
            Not connected
          </button>
        </div>
        <p className="repo-toolbar__note">
          GitHub App installation is a later phase. The connection controls below
          are shown for layout only.
        </p>
      </div>

      {mode === "preview" ? (
        <>
          <DemoNotice>
            Example repositories. Names, branches, scan times and counts are
            illustrative and are not read from GitHub.
          </DemoNotice>

          <div className="repo-grid">
            {previewRepositories.map((repo) => {
              const total =
                repo.severity.critical + repo.severity.high + repo.severity.medium + repo.severity.low;
              return (
                <article className="repo-card" key={repo.id}>
                  <header className="repo-card__head">
                    <span className="repo-card__icon" aria-hidden="true">
                      <IconRepository />
                    </span>
                    <div className="repo-card__identity">
                      <h2>{repo.name}</h2>
                      <p>
                        <span className="branch-chip">{repo.branch}</span>
                        {repo.language}
                      </p>
                    </div>
                    <ScanStatusBadge status={repo.scanStatus} />
                  </header>

                  <dl className="repo-card__stats">
                    <div>
                      <dt>Last scan</dt>
                      <dd>{repo.lastScan}</dd>
                    </div>
                    <div>
                      <dt>Open findings</dt>
                      <dd>{total}</dd>
                    </div>
                    <div>
                      <dt>Connection</dt>
                      <dd className="repo-card__connected">GitHub · connected</dd>
                    </div>
                  </dl>

                  <div className="repo-card__severity" aria-hidden="true">
                    {(["critical", "high", "medium", "low"] as const).map((severity: Severity) =>
                      repo.severity[severity] > 0 ? (
                        <span
                          key={severity}
                          className={`repo-card__seg repo-card__seg--${severity}`}
                          style={{ flexGrow: repo.severity[severity] }}
                        />
                      ) : null,
                    )}
                  </div>
                  <ul className="repo-card__legend">
                    {(["critical", "high", "medium", "low"] as const).map((severity) => (
                      <li key={severity}>
                        <span className={`dot dot--${severity}`} aria-hidden="true" />
                        {severityLabels[severity]} {repo.severity[severity]}
                      </li>
                    ))}
                  </ul>

                  <footer className="repo-card__actions">
                    <Link
                      className="btn btn--ghost"
                      to={`/findings?repo=${encodeURIComponent(repo.name)}`}
                    >
                      View findings <IconArrowRight />
                    </Link>
                    <Button
                      variant="quiet"
                      disabled
                      title="Scan dispatch arrives with the GitHub App integration"
                    >
                      Scan now
                    </Button>
                    <Button
                      variant="quiet"
                      disabled
                      title="Repository settings arrive with the GitHub App integration"
                    >
                      Manage
                    </Button>
                  </footer>
                </article>
              );
            })}
          </div>
        </>
      ) : (
        <div className="panel">
          <EmptyState
            icon={<IconRepository />}
            title="No repositories connected"
            description="Connect the SecureFlow GitHub App to a repository to begin receiving scanner results. Installation, permissions and scan dispatch are implemented in the GitHub integration phase; nothing is connected in this workspace yet."
            action={
              <div className="empty-state__actions">
                <Button variant="primary" disabled title="GitHub App integration is a later phase">
                  Connect GitHub
                </Button>
                <Button variant="quiet" onClick={() => setMode("preview")}>
                  Show example repositories
                </Button>
              </div>
            }
          />
          <p className="empty-state__footnote">
            <IconShield /> Empty by design — the dashboard does not invent
            repositories when no installation exists.
          </p>
        </div>
      )}
    </>
  );
}
