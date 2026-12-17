import { useCallback, useEffect, useState } from "react";

import { Alert } from "../../components/Alert";
import { useOrganisation } from "../organisations/OrganisationProvider";
import { listFindings, transitionFinding } from "../../lib/queries/findings";
import { rankOf } from "../../lib/schemas/organisation";
import {
  TRANSITION_TARGETS,
  type Finding,
  type FindingStatus,
} from "../../lib/schemas/finding";

const STATUS_LABELS: Record<FindingStatus, string> = {
  open: "Open",
  fixed: "Fixed",
  accepted: "Accepted risk",
  false_positive: "False positive",
  reopened: "Reopened",
};

const TARGET_LABELS: Record<FindingStatus, string> = {
  open: "Reopen",
  fixed: "Mark fixed",
  accepted: "Accept risk",
  false_positive: "False positive",
  reopened: "Reopen",
};

/**
 * Real findings and triage actions for the current organisation (Phase 6).
 * Reads run under RLS; every status change goes through the audited
 * transition_finding RPC, which writes the finding event and audit row.
 * Viewers see the list read-only; developers and above can triage.
 */
export function FindingsPanel() {
  const { currentOrgId, currentOrganisation, currentMembership } =
    useOrganisation();
  const [findings, setFindings] = useState<Finding[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<{
    id: string;
    to: FindingStatus;
  } | null>(null);
  const [reason, setReason] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);

  const callerRank = currentMembership ? rankOf(currentMembership.role) : 0;
  const canTriage =
    callerRank >= rankOf("developer") && currentMembership?.status === "active";

  const load = useCallback(async () => {
    if (!currentOrgId) return;
    setLoading(true);
    setError(null);
    try {
      setFindings(await listFindings(currentOrgId));
    } catch (loadError) {
      setError(
        loadError instanceof Error
          ? loadError.message
          : "Findings could not be loaded. Try again.",
      );
    } finally {
      setLoading(false);
    }
  }, [currentOrgId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!currentOrgId || !currentOrganisation) {
    return <p className="settings-copy">No active organisation selected.</p>;
  }

  async function confirm() {
    if (!pending) return;
    const finding = findings.find((item) => item.id === pending.id);
    if (!finding) return;
    setBusyId(finding.id);
    setError(null);
    try {
      await transitionFinding(finding, pending.to, reason);
      setPending(null);
      setReason("");
      await load();
    } catch (changeError) {
      setError(
        changeError instanceof Error
          ? changeError.message
          : "That finding could not be updated. Try again.",
      );
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section className="panel" aria-labelledby="findings-panel-title">
      <h2 id="findings-panel-title">Findings in {currentOrganisation.name}</h2>
      <p className="settings-copy">
        Live findings from connected scans. Triage changes are audited;
        accepting a risk requires a reason.
      </p>
      {error ? <Alert>{error}</Alert> : null}
      {loading ? (
        <p className="settings-copy">Loading findings…</p>
      ) : findings.length === 0 ? (
        <p className="settings-copy">
          No findings yet. Run a scan from a pull request or push to populate
          this list.
        </p>
      ) : (
        <ul className="team-list">
          {findings.map((finding) => (
            <li key={finding.id} className="team-member">
              <span className="team-member__id">
                <strong>{finding.rule_id}</strong> · {finding.scanner_id} ·{" "}
                {finding.severity} · {STATUS_LABELS[finding.status]}
                {finding.title ? ` · ${finding.title}` : ""}
              </span>
              {canTriage ? (
                <span className="team-member__actions">
                  {TRANSITION_TARGETS[finding.status].map((target) => (
                    <button
                      key={target}
                      type="button"
                      disabled={busyId === finding.id}
                      onClick={() => {
                        setPending({ id: finding.id, to: target });
                        setReason("");
                      }}
                    >
                      {TARGET_LABELS[target]}
                    </button>
                  ))}
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {pending ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void confirm();
          }}
        >
          <label>
            {pending.to === "accepted"
              ? "Reason for accepting this risk (required) "
              : "Reason (optional) "}
            <input
              aria-label="Transition reason"
              value={reason}
              maxLength={1000}
              onChange={(event) => setReason(event.target.value)}
            />
          </label>{" "}
          <button
            type="submit"
            disabled={
              busyId !== null ||
              (pending.to === "accepted" && reason.trim() === "")
            }
          >
            Confirm {TARGET_LABELS[pending.to].toLowerCase()}
          </button>{" "}
          <button
            type="button"
            onClick={() => {
              setPending(null);
              setReason("");
            }}
          >
            Cancel
          </button>
        </form>
      ) : null}
      {canTriage ? null : (
        <p className="settings-copy">
          Only organisation developers and above can change finding status.
        </p>
      )}
    </section>
  );
}
