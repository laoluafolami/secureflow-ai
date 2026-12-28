import { useCallback, useEffect, useState, type FormEvent } from "react";

import { Alert } from "../../components/Alert";
import { useAuth } from "../auth/AuthProvider";
import { useOrganisation } from "./OrganisationProvider";
import {
  inviteOrganisationMember,
  listOrganisationMembers,
  setMemberRole,
  setMemberStatus,
  transferOwnership,
} from "../../lib/queries/organisations";
import {
  rankOf,
  type AssignableRole,
  type AssignableStatus,
  type OrganisationMember,
} from "../../lib/schemas/organisation";

const ASSIGNABLE_ROLES: readonly AssignableRole[] = [
  "viewer",
  "developer",
  "security_manager",
  "admin",
];

const ASSIGNABLE_STATUSES: readonly AssignableStatus[] = [
  "active",
  "suspended",
  "removed",
];

/**
 * Team administration for the current organisation (Phase 2 P2.8).
 *
 * Every change goes through the audited membership RPCs; this panel only
 * renders controls the caller's rank plausibly allows (admin or above, never
 * on their own row) and always surfaces the server's refusal. The RPCs are
 * the boundary — a hidden control here is never the security mechanism.
 */
export function TeamPanel() {
  const { user } = useAuth();
  const { currentOrgId, currentOrganisation, currentMembership } =
    useOrganisation();
  const [members, setMembers] = useState<OrganisationMember[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyUserId, setBusyUserId] = useState<string | null>(null);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<AssignableRole>("developer");
  const [inviting, setInviting] = useState(false);
  const [inviteNotice, setInviteNotice] = useState<string | null>(null);
  const [inviteError, setInviteError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!currentOrgId) return;
    setLoading(true);
    setError(null);
    try {
      setMembers(await listOrganisationMembers(currentOrgId));
    } catch (loadError) {
      setError(
        loadError instanceof Error
          ? loadError.message
          : "The member list could not be loaded. Try again.",
      );
    } finally {
      setLoading(false);
    }
  }, [currentOrgId]);

  useEffect(() => {
    void load();
  }, [load]);

  const callerRank = currentMembership ? rankOf(currentMembership.role) : 0;
  const isAdmin = callerRank >= rankOf("admin") && currentMembership?.status === "active";
  const isOwner = currentMembership?.role === "owner" && currentMembership.status === "active";

  async function act(
    targetUserId: string,
    run: () => Promise<unknown>,
  ): Promise<void> {
    setBusyUserId(targetUserId);
    setError(null);
    try {
      await run();
      await load();
    } catch (actionError) {
      setError(
        actionError instanceof Error
          ? actionError.message
          : "That change could not be applied. Try again.",
      );
    } finally {
      setBusyUserId(null);
    }
  }

  async function invite(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!currentOrgId || inviting) return;
    setInviting(true);
    setInviteNotice(null);
    setInviteError(null);
    try {
      const result = await inviteOrganisationMember(currentOrgId, {
        email: inviteEmail,
        role: inviteRole,
      });
      setInviteEmail("");
      setInviteNotice(
        result.invitation_sent
          ? `Invitation email sent to ${result.email}. They appear below as invited.`
          : `${result.email} already has an account and was added as invited. Activate their membership below once they are ready.`,
      );
      await load();
    } catch (inviteFailure) {
      setInviteError(
        inviteFailure instanceof Error
          ? inviteFailure.message
          : "The invitation could not be sent. Try again.",
      );
    } finally {
      setInviting(false);
    }
  }

  if (!currentOrgId || !currentOrganisation) {
    return <p className="settings-copy">No active organisation selected.</p>;
  }

  return (
    <div>
      <p className="settings-copy">
        Members of <strong>{currentOrganisation.name}</strong>
        {currentOrganisation.is_personal ? " (your personal workspace)" : ""}.
        Role and status changes are audited and enforced by the server.
      </p>
      {error ? <Alert>{error}</Alert> : null}
      {isAdmin && !currentOrganisation.is_personal ? (
        <form className="team-invite" onSubmit={(event) => void invite(event)}>
          <p className="settings-copy">
            Invite someone by email. New users receive a Supabase invitation
            link; existing accounts are added as invited straight away.
          </p>
          {inviteError ? <Alert>{inviteError}</Alert> : null}
          {inviteNotice ? <p className="settings-copy">{inviteNotice}</p> : null}
          <label>
            Email{" "}
            <input
              type="email"
              required
              maxLength={254}
              value={inviteEmail}
              disabled={inviting}
              onChange={(event) => setInviteEmail(event.target.value)}
              placeholder="teammate@example.com"
            />
          </label>{" "}
          <label>
            Role{" "}
            <select
              aria-label="Invitation role"
              value={inviteRole}
              disabled={inviting}
              onChange={(event) =>
                setInviteRole(event.target.value as AssignableRole)
              }
            >
              {ASSIGNABLE_ROLES.map((role) => (
                <option key={role} value={role}>
                  {role}
                </option>
              ))}
            </select>
          </label>{" "}
          <button type="submit" disabled={inviting || inviteEmail.trim() === ""}>
            {inviting ? "Sending invitation…" : "Invite member"}
          </button>
        </form>
      ) : null}
      {currentOrganisation.is_personal && isAdmin ? (
        <p className="settings-copy">
          This is your personal single-user workspace. Create a team
          organisation in the workspace switcher to invite members.
        </p>
      ) : null}
      {loading ? (
        <p className="settings-copy">Loading members…</p>
      ) : (
        <ul className="team-list">
          {members.map((member) => {
            const isSelf = member.user_id === user?.id;
            const busy = busyUserId === member.user_id;
            return (
              <li key={member.user_id} className="team-member">
                <span className="team-member__id">
                  <code>{isSelf ? `${member.user_id} (you)` : member.user_id}</code>{" "}
                  · {member.role} · {member.status}
                </span>
                {isAdmin && !isSelf && member.status !== "removed" ? (
                  <span className="team-member__actions">
                    <label>
                      Role{" "}
                      <select
                        aria-label={`Role for ${member.user_id}`}
                        value={
                          member.role === "owner" ? "admin" : member.role
                        }
                        disabled={busy || member.role === "owner"}
                        onChange={(event) =>
                          void act(member.user_id, () =>
                            setMemberRole(
                              currentOrgId,
                              member.user_id,
                              event.target.value as AssignableRole,
                            ),
                          )
                        }
                      >
                        {ASSIGNABLE_ROLES.map((role) => (
                          <option key={role} value={role}>
                            {role}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Status{" "}
                      <select
                        aria-label={`Status for ${member.user_id}`}
                        value={member.status === "invited" ? "active" : member.status}
                        disabled={busy}
                        onChange={(event) =>
                          void act(member.user_id, () =>
                            setMemberStatus(
                              currentOrgId,
                              member.user_id,
                              event.target.value as AssignableStatus,
                            ),
                          )
                        }
                      >
                        {ASSIGNABLE_STATUSES.map((status) => (
                          <option key={status} value={status}>
                            {status}
                          </option>
                        ))}
                      </select>
                    </label>
                    {isOwner && member.role !== "owner" ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void act(member.user_id, () =>
                            transferOwnership(currentOrgId, member.user_id),
                          )
                        }
                      >
                        Transfer ownership
                      </button>
                    ) : null}
                  </span>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      {!isAdmin ? (
        <p className="settings-copy">
          Only organisation admins and owners can change roles or statuses.
        </p>
      ) : null}
    </div>
  );
}
