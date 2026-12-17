import { useState } from "react";

import { IconHistory, IconShield } from "../../../components/icons";
import { ScanStatusBadge } from "../components/primitives";
import { DemoNotice, PageHeader } from "../components/primitives";
import { ScansPanel } from "../../reporting/ReportingPanels";
import { previewScans } from "../data/previewData";

/**
 * Scan history — a selectable timeline with per-scanner results and a
 * current-versus-previous comparison. Preview only: no run logs are exposed and
 * nothing can be re-triggered from this screen.
 */
export function ScansPage() {
  const [selectedId, setSelectedId] = useState(previewScans[0]?.id ?? "");
  const [compare, setCompare] = useState(true);

  const selectedIndex = previewScans.findIndex((scan) => scan.id === selectedId);
  const selected = previewScans[selectedIndex] ?? previewScans[0];
  // Compare against the previous run of the same repository, not simply the
  // next item in the global timeline — otherwise the delta is meaningless.
  const previous =
    previewScans
      .slice(selectedIndex + 1)
      .find((scan) => scan.repository === selected?.repository) ?? null;

  return (
    <>
      <PageHeader
        eyebrow="Scan history"
        title="Pipeline timeline"
        description="Every scanner run, its duration and the change in findings since the run before it."
        aside={<span className="count-chip count-chip--quiet">Last 6 runs</span>}
      />

      <ScansPanel />

      <DemoNotice>
        Example runs. Durations, commits and scanner counts are illustrative; no
        pipeline has executed against this workspace.
      </DemoNotice>

      <div className="scans-layout">
        <section className="panel scan-list" aria-label="Scan runs">
          <header className="panel__head">
            <div className="panel__titles">
              <p className="panel__eyebrow">Runs</p>
              <h2>Most recent first</h2>
            </div>
          </header>
          <ol className="scan-list__items">
            {previewScans.map((scan) => (
              <li key={scan.id}>
                <button
                  type="button"
                  className={`scan-list__item${scan.id === selected?.id ? " is-active" : ""}`}
                  aria-pressed={scan.id === selected?.id}
                  onClick={() => setSelectedId(scan.id)}
                >
                  <span className={`scan-list__rail scan-list__rail--${scan.status}`} aria-hidden="true" />
                  <span className="scan-list__body">
                    <span className="scan-list__top">
                      <strong>{scan.repository}</strong>
                      <ScanStatusBadge status={scan.status} />
                    </span>
                    <span className="scan-list__meta">
                      <code>{scan.commit}</code> · {scan.branch} · {scan.trigger}
                    </span>
                    <span className="scan-list__foot">
                      <span>{scan.started}</span>
                      <span>
                        {scan.findings} findings
                        {scan.delta !== 0 && scan.status !== "running"
                          ? ` · ${scan.delta > 0 ? "+" : ""}${scan.delta}`
                          : ""}
                      </span>
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ol>
        </section>

        {selected ? (
          <section className="panel scan-detail" aria-label={`Scan ${selected.id}`}>
            <header className="scan-detail__head">
              <div>
                <p className="panel__eyebrow">{selected.id}</p>
                <h2>
                  {selected.repository} <span>· {selected.branch}</span>
                </h2>
                <p className="scan-detail__commit">
                  <code>{selected.commit}</code> · {selected.trigger} · {selected.started}
                </p>
              </div>
              <ScanStatusBadge status={selected.status} />
            </header>

            <div className="scan-detail__metrics">
              <div>
                <p className="scan-detail__metric-label">Findings</p>
                <p className="scan-detail__metric-value">{selected.findings}</p>
              </div>
              <div>
                <p className="scan-detail__metric-label">Duration</p>
                <p className="scan-detail__metric-value">
                  {selected.durationSeconds > 0 ? `${selected.durationSeconds}s` : "—"}
                </p>
              </div>
              <div>
                <p className="scan-detail__metric-label">Scanners</p>
                <p className="scan-detail__metric-value">
                  {selected.scanners.filter((scanner) => scanner.status !== "skipped").length}
                  <span> / 4</span>
                </p>
              </div>
              <div>
                <p className="scan-detail__metric-label">Net change</p>
                <p
                  className={`scan-detail__metric-value${
                    selected.delta > 0 ? " is-worse" : selected.delta < 0 ? " is-better" : ""
                  }`}
                >
                  {selected.status === "running"
                    ? "—"
                    : `${selected.delta > 0 ? "+" : ""}${selected.delta}`}
                </p>
              </div>
            </div>

            <div className="scan-detail__section-head">
              <div>
                <p className="panel__eyebrow">Per scanner</p>
                <h3>Scanner breakdown</h3>
              </div>
            </div>
            <table className="data-table data-table--compact">
              <caption className="sr-only">Results for each scanner in this run</caption>
              <thead>
                <tr>
                  <th scope="col">Scanner</th>
                  <th scope="col">Result</th>
                  <th scope="col">Findings</th>
                  <th scope="col">Time</th>
                </tr>
              </thead>
              <tbody>
                {selected.scanners.map((scanner) => (
                  <tr key={scanner.name}>
                    <td>{scanner.name}</td>
                    <td>
                      <span className={`scanner-result scanner-result--${scanner.status}`}>
                        {scanner.status}
                      </span>
                    </td>
                    <td>{scanner.findings}</td>
                    <td className="cell-muted">
                      {scanner.seconds > 0 ? `${scanner.seconds}s` : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            <div className="compare">
              <div className="compare__head">
                <div>
                  <p className="panel__eyebrow">Historical comparison</p>
                  <h3>Against the previous run</h3>
                </div>
                <button
                  type="button"
                  className="switch"
                  role="switch"
                  aria-checked={compare}
                  onClick={() => setCompare((value) => !value)}
                >
                  <span className="switch__track" aria-hidden="true">
                    <span className="switch__thumb" />
                  </span>
                  Compare
                </button>
              </div>

              {compare ? (
                previous ? (
                  <div className="compare__grid">
                    <div className="compare__cell">
                      <p>Findings</p>
                      <strong>{selected.findings}</strong>
                      <span>was {previous.findings}</span>
                    </div>
                    <div className="compare__cell">
                      <p>Duration</p>
                      <strong>{selected.durationSeconds > 0 ? `${selected.durationSeconds}s` : "—"}</strong>
                      <span>was {previous.durationSeconds}s</span>
                    </div>
                    <div className="compare__cell">
                      <p>Delta</p>
                      <strong
                        className={
                          selected.delta > 0 ? "is-worse" : selected.delta < 0 ? "is-better" : ""
                        }
                      >
                        {selected.delta > 0 ? "+" : ""}
                        {selected.delta}
                      </strong>
                      <span>{selected.delta < 0 ? "fewer findings" : "vs previous"}</span>
                    </div>
                  </div>
                ) : (
                  <p className="compare__empty">
                    This is the earliest run in the preview window, so there is
                    nothing to compare against.
                  </p>
                )
              ) : (
                <p className="compare__empty">Comparison hidden.</p>
              )}
            </div>

            <footer className="scan-detail__foot">
              <IconHistory /> Preview runs only — scanner logs and re-runs are not
              available until ingestion and dispatch exist.
              <span className="scan-detail__foot-mark">
                <IconShield /> Runner-side execution
              </span>
            </footer>
          </section>
        ) : null}
      </div>
    </>
  );
}
