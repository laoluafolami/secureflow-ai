import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";

import { Button } from "../../../components/Button";
import { AiAssistantPanel } from "../../assistant/AiAssistantPanel";
import { FindingsPanel } from "../../findings/FindingsPanel";
import { IconClose, IconFinding, IconSearch } from "../../../components/icons";
import { DetailDrawer } from "../components/DetailDrawer";
import {
  DemoNotice,
  FindingStatusBadge,
  PageHeader,
  SeverityBadge,
} from "../components/primitives";
import {
  filterFindings,
  previewFindings,
  severityLabels,
  severityOrder,
  severityTotals,
  type Finding,
  type Severity,
  type SeverityFilter,
} from "../data/previewData";

function initialSeverity(raw: string | null): SeverityFilter {
  return raw !== null && (severityOrder as readonly string[]).includes(raw)
    ? (raw as Severity)
    : "all";
}

/**
 * Findings screen — filter, search, table and a read-only detail drawer.
 *
 * Filtering is local and immediate; the URL seeds the severity and repository
 * filters so links from the overview and repositories screens land pre-filtered.
 * There is no write path: the drawer explains remediation but never claims to
 * change a finding's state.
 */
export function FindingsPage() {
  const [params] = useSearchParams();
  const [severity, setSeverity] = useState<SeverityFilter>(() =>
    initialSeverity(params.get("severity")),
  );
  const [query, setQuery] = useState(() => params.get("repo") ?? "");
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const counts = severityTotals(previewFindings);
  const results = useMemo(
    () => filterFindings(previewFindings, { severity, query }),
    [severity, query],
  );
  const selected = previewFindings.find((finding) => finding.id === selectedId) ?? null;

  const clearFilters = () => {
    setSeverity("all");
    setQuery("");
  };

  return (
    <>
      <PageHeader
        eyebrow="Findings"
        title="Security findings"
        description="Normalised across Gitleaks, Semgrep, Trivy and Checkov. Severity, location and remediation guidance in one place."
        aside={
          <div className="page-head__snapshot">
            <span className="count-chip">{previewFindings.length} total</span>
            <span className="count-chip count-chip--quiet">
              {severityTotals().critical} critical open
            </span>
          </div>
        }
      />

      <FindingsPanel />

      <AiAssistantPanel />

      <DemoNotice>
        Example findings. Rule ids and file paths are illustrative; no scanner has
        run against a real repository in this workspace.
      </DemoNotice>

      <div className="findings-toolbar">
        <label className="search-field">
          <span className="search-field__icon" aria-hidden="true">
            <IconSearch />
          </span>
          <span className="sr-only">Search findings</span>
          <input
            type="search"
            className="search-field__input"
            placeholder="Search title, repository, rule or file"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          {query.length > 0 ? (
            <button
              type="button"
              className="search-field__clear"
              aria-label="Clear search"
              onClick={() => setQuery("")}
            >
              <IconClose />
            </button>
          ) : null}
        </label>

        <div className="filter-chips" role="group" aria-label="Filter by severity">
          <button
            type="button"
            className={`filter-chip${severity === "all" ? " is-active" : ""}`}
            aria-pressed={severity === "all"}
            onClick={() => setSeverity("all")}
          >
            All <span>{previewFindings.length}</span>
          </button>
          {severityOrder.map((level) => (
            <button
              key={level}
              type="button"
              className={`filter-chip filter-chip--${level}${severity === level ? " is-active" : ""}`}
              aria-pressed={severity === level}
              onClick={() => setSeverity(level)}
            >
              {severityLabels[level]} <span>{counts[level]}</span>
            </button>
          ))}
        </div>
      </div>

      <p className="results-line" role="status" aria-live="polite">
        Showing <strong>{results.length}</strong> of {previewFindings.length} findings
        {severity !== "all" ? ` · ${severityLabels[severity]} only` : ""}
        {query.trim().length > 0 ? ` · “${query.trim()}”` : ""}
      </p>

      {results.length === 0 ? (
        <div className="panel">
          <div className="empty-inline">
            <span className="empty-inline__icon" aria-hidden="true">
              <IconFinding />
            </span>
            <div>
              <h2>No findings match these filters</h2>
              <p>Try a different severity, or clear the search text.</p>
            </div>
            <Button variant="ghost" onClick={clearFilters}>
              Clear filters
            </Button>
          </div>
        </div>
      ) : (
        <div className="table-card">
          <table className="data-table">
            <caption className="sr-only">
              Security findings with severity, repository, scanner and status
            </caption>
            <thead>
              <tr>
                <th scope="col">Severity</th>
                <th scope="col">Finding</th>
                <th scope="col" className="col-hide-md">
                  Repository
                </th>
                <th scope="col" className="col-hide-sm">
                  Scanner
                </th>
                <th scope="col" className="col-hide-sm">
                  Status
                </th>
                <th scope="col" className="col-hide-md">
                  Detected
                </th>
              </tr>
            </thead>
            <tbody>
              {results.map((finding) => (
                <tr key={finding.id} className={finding.status === "resolved" ? "is-resolved" : ""}>
                  <td data-label="Severity">
                    <SeverityBadge severity={finding.severity} />
                  </td>
                  <td data-label="Finding">
                    <button
                      type="button"
                      className="finding-link"
                      aria-haspopup="dialog"
                      onClick={() => setSelectedId(finding.id)}
                    >
                      {finding.title}
                    </button>
                    <p className="finding-cell__meta">
                      <code>{finding.id}</code> · {finding.file}:{finding.line}
                    </p>
                  </td>
                  <td data-label="Repository" className="col-hide-md">
                    <span className="repo-chip">{finding.repository}</span>
                  </td>
                  <td data-label="Scanner" className="col-hide-sm">
                    <span className="cell-muted">{finding.scanner}</span>
                  </td>
                  <td data-label="Status" className="col-hide-sm">
                    <FindingStatusBadge status={finding.status} />
                  </td>
                  <td data-label="Detected" className="col-hide-md">
                    <span className="cell-muted">{finding.detected}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <DetailDrawer
        open={selected !== null}
        onClose={() => setSelectedId(null)}
        eyebrow={selected ? `${selected.id} · ${selected.scanner}` : "Finding"}
        title={selected?.title ?? ""}
        footer={
          <p className="drawer__note">
            Read-only preview. Finding state changes, ownership and ticket links
            arrive with the persistence layer; nothing here is written to a
            database.
          </p>
        }
      >
        {selected ? <FindingDetail finding={selected} /> : null}
      </DetailDrawer>
    </>
  );
}

function FindingDetail({ finding }: { readonly finding: Finding }) {
  return (
    <div className="finding-detail">
      <div className="finding-detail__badges">
        <SeverityBadge severity={finding.severity} />
        <FindingStatusBadge status={finding.status} />
      </div>

      <p className="finding-detail__lede">{finding.description}</p>

      <div className="callout callout--impact">
        <p className="callout__label">Impact</p>
        <p>{finding.impact}</p>
      </div>

      <dl className="detail-grid">
        <div>
          <dt>Repository</dt>
          <dd>{finding.repository}</dd>
        </div>
        <div>
          <dt>Branch</dt>
          <dd>{finding.branch}</dd>
        </div>
        <div>
          <dt>Location</dt>
          <dd className="detail-grid__mono">
            {finding.file}:{finding.line}
          </dd>
        </div>
        <div>
          <dt>Rule</dt>
          <dd className="detail-grid__mono">{finding.rule}</dd>
        </div>
        <div>
          <dt>Scanner</dt>
          <dd>{finding.scanner}</dd>
        </div>
        <div>
          <dt>Detected</dt>
          <dd>{finding.detected}</dd>
        </div>
      </dl>

      <section className="finding-detail__section" aria-labelledby="remediation-heading">
        <h3 id="remediation-heading">Remediation guidance</h3>
        <p className="finding-detail__section-note">
          Suggested steps, in order. Review and test every change before applying it.
        </p>
        <ol className="remediation-steps">
          {finding.remediation.map((step, index) => (
            <li key={step}>
              <span className="remediation-steps__index">{String(index + 1).padStart(2, "0")}</span>
              <span>{step}</span>
            </li>
          ))}
        </ol>
      </section>

      <section className="finding-detail__section" aria-labelledby="references-heading">
        <h3 id="references-heading">References</h3>
        <ul className="reference-list">
          {finding.references.map((reference) => (
            <li key={reference}>{reference}</li>
          ))}
        </ul>
      </section>
    </div>
  );
}
