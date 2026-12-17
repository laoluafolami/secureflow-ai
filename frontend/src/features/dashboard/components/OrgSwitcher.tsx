import { useState, type FormEvent } from "react";

import { useOrganisation } from "../../organisations/OrganisationProvider";

/**
 * Workspace switcher (Phase 2 P2.6).
 *
 * Lists the signed-in user's active organisations, switches the current
 * workspace (persisted by the organisation provider), and creates a new
 * shared organisation inline. Role and status administration lives on the
 * Settings screen's Team section.
 */
export function OrgSwitcher() {
  const {
    status,
    memberships,
    currentOrgId,
    currentMembership,
    error,
    selectOrganisation,
    createOrganisation,
  } = useOrganisation();
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const active = memberships.filter((m) => m.status === "active");

  async function onCreate(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setFormError(null);
    try {
      await createOrganisation(name);
      setName("");
      setCreating(false);
    } catch (createError) {
      setFormError(
        createError instanceof Error
          ? createError.message
          : "The organisation could not be created. Try again.",
      );
    } finally {
      setBusy(false);
    }
  }

  if (status === "loading") {
    return (
      <div className="sidebar__workspace">
        <span className="sidebar__workspace-label">Workspace</span>
        <span className="sidebar__workspace-name">Loading…</span>
      </div>
    );
  }

  if (status === "error") {
    return (
      <div className="sidebar__workspace">
        <span className="sidebar__workspace-label">Workspace</span>
        <span className="sidebar__workspace-name" role="alert">
          {error ?? "Could not load workspaces"}
        </span>
      </div>
    );
  }

  return (
    <div className="sidebar__workspace">
      <label className="sidebar__workspace-label" htmlFor="org-switcher">
        Workspace
      </label>
      {active.length > 0 ? (
        <select
          id="org-switcher"
          className="sidebar__workspace-name"
          value={currentOrgId ?? ""}
          onChange={(event) => selectOrganisation(event.target.value)}
        >
          {active.map((membership) => (
            <option key={membership.org_id} value={membership.org_id}>
              {membership.organisation.name}
              {membership.organisation.is_personal ? " (personal)" : ""}
            </option>
          ))}
        </select>
      ) : (
        <span className="sidebar__workspace-name">No active workspace</span>
      )}
      {currentMembership ? (
        <span className="sidebar__workspace-role">
          Your role: {currentMembership.role}
          {currentMembership.status !== "active"
            ? ` (${currentMembership.status})`
            : ""}
        </span>
      ) : null}
      {creating ? (
        <form onSubmit={onCreate} className="org-switcher__create">
          <label htmlFor="org-create-name">New organisation name</label>
          <input
            id="org-create-name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={120}
            required
          />
          {formError ? (
            <span role="alert" className="org-switcher__error">
              {formError}
            </span>
          ) : null}
          <button type="submit" disabled={busy}>
            {busy ? "Creating…" : "Create"}
          </button>
          <button
            type="button"
            onClick={() => setCreating(false)}
            disabled={busy}
          >
            Cancel
          </button>
        </form>
      ) : (
        <button
          type="button"
          className="org-switcher__new"
          onClick={() => setCreating(true)}
        >
          + New organisation
        </button>
      )}
    </div>
  );
}
