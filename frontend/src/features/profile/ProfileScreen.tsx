import { useState } from "react";
import { Link } from "react-router-dom";

import { Alert } from "../../components/Alert";
import { Button } from "../../components/Button";
import { ThemeToggle } from "../../components/ThemeToggle";
import {
  BrandMark,
  IconArrowLeft,
  IconCheck,
  IconLock,
  IconLogOut,
  IconPencil,
} from "../../components/icons";
import type { Profile } from "../../lib/schemas/profile";
import { useAuth } from "../auth/AuthProvider";
import { ProfileForm } from "./ProfileForm";

/** 10 December 2026 — stable across locales and CI machines. */
function formatJoined(isoTimestamp: string | undefined): string {
  if (!isoTimestamp) {
    return "Unknown";
  }
  const date = new Date(isoTimestamp);
  if (Number.isNaN(date.getTime())) {
    return "Unknown";
  }
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(date);
}

function initialsFor(profile: Profile | null, email: string | undefined): string {
  const name = profile?.display_name?.trim();
  if (name) {
    const parts = name.split(/\s+/).slice(0, 2);
    return parts.map((part) => part[0]?.toUpperCase() ?? "").join("");
  }
  return email?.[0]?.toUpperCase() ?? "?";
}

/**
 * The authenticated workspace landing screen (plan T6 — profile UI only).
 *
 * This is not the dashboard: it shows the signed-in identity, the editable
 * profile fields and sign-out. It is a standalone account screen, so it carries
 * an explicit "Back to Dashboard" link rather than duplicating the shell — a
 * user who lands here is never stranded.
 */
export function ProfileScreen() {
  const { user, profile, signOut, applyProfile } = useAuth();
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState<string | null>(null);

  const displayName = profile?.display_name?.trim() || "Unnamed profile";
  const email = user?.email ?? "No email on this account";

  async function handleSignOut() {
    if (signingOut) {
      return;
    }
    setSigningOut(true);
    setSignOutError(null);
    try {
      const error = await signOut();
      if (error) {
        setSignOutError("We could not sign you out. Check your connection and try again.");
      }
    } finally {
      setSigningOut(false);
    }
  }

  function handleSaved(updated: Profile) {
    applyProfile(updated);
    setEditing(false);
    setSaved(true);
  }

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="app-header__brand">
          <span className="app-header__mark">
            <BrandMark size={26} />
          </span>
          <span className="app-header__wordmark">
            SecureFlow <span>AI</span>
          </span>
        </div>
        <div className="app-header__actions">
          <ThemeToggle />
          <Button
            variant="quiet"
            onClick={handleSignOut}
            loading={signingOut}
            loadingLabel="Signing out…"
            icon={<IconLogOut />}
          >
            Sign out
          </Button>
        </div>
      </header>

      <main className="workspace">
        <div className="workspace__intro">
          <Link to="/dashboard" className="text-link text-link--back">
            <IconArrowLeft /> Back to Dashboard
          </Link>
          <p className="workspace__eyebrow">Account</p>
          <h1>Your profile</h1>
          <p className="workspace__lede">
            The identity this workspace sees. Every read and write below runs with
            your own session, so Row Level Security decides what exists — not this
            page.
          </p>
        </div>

        {signOutError ? <Alert>{signOutError}</Alert> : null}

        <div className="workspace__grid">
          <section className="identity-card" aria-label="Signed-in identity">
            <div className="identity-card__portrait">
              {profile?.avatar_url ? (
                // A plain external URL from the profile row; no upload pipeline yet.
                <img src={profile.avatar_url} alt="" referrerPolicy="no-referrer" />
              ) : (
                <span className="identity-card__monogram" aria-hidden="true">
                  {initialsFor(profile, user?.email)}
                </span>
              )}
              <span className="identity-card__pulse" aria-hidden="true" />
            </div>

            <h2 className="identity-card__name">{displayName}</h2>
            <p className="identity-card__email">{email}</p>

            <span className="identity-card__badge">
              <span aria-hidden="true">●</span> Active session
            </span>

            <dl className="meta-list">
              <div>
                <dt>Member since</dt>
                <dd>{formatJoined(user?.created_at)}</dd>
              </div>
              <div>
                <dt>Account ID</dt>
                <dd className="meta-list__mono" title={user?.id}>
                  {user?.id ? `${user.id.slice(0, 8)}…${user.id.slice(-4)}` : "Unavailable"}
                </dd>
              </div>
            </dl>
          </section>

          <section className="panel-card" aria-labelledby="profile-details-heading">
            <header className="panel-card__head">
              <div>
                <p className="panel-card__eyebrow">Profile details</p>
                <h2 id="profile-details-heading">
                  {editing ? "Edit your details" : "What your workspace shows"}
                </h2>
              </div>
              {!editing ? (
                <Button
                  variant="ghost"
                  icon={<IconPencil />}
                  onClick={() => {
                    setEditing(true);
                    setSaved(false);
                  }}
                >
                  Edit
                </Button>
              ) : null}
            </header>

            {saved ? (
              <p className="save-toast" role="status">
                <IconCheck /> Profile saved
              </p>
            ) : null}

            {editing && profile ? (
              <ProfileForm
                profile={profile}
                onSaved={handleSaved}
                onCancel={() => {
                  setEditing(false);
                }}
              />
            ) : (
              <dl className="detail-list">
                <div>
                  <dt>Display name</dt>
                  <dd>{profile?.display_name || "Not set"}</dd>
                </div>
                <div>
                  <dt>Avatar URL</dt>
                  <dd className="detail-list__url">
                    {profile?.avatar_url ? (
                      <a href={profile.avatar_url} rel="noreferrer noopener" target="_blank">
                        {profile.avatar_url}
                      </a>
                    ) : (
                      "Not set"
                    )}
                  </dd>
                </div>
                <div>
                  <dt>Email</dt>
                  <dd>{email}</dd>
                </div>
              </dl>
            )}
          </section>

          <section className="note-card" aria-label="How this is protected">
            <span className="note-card__icon" aria-hidden="true">
              <IconLock />
            </span>
            <div>
              <h2>Enforced server-side</h2>
              <p>
                The browser never holds a service-role key. Reads and writes use
                your session token, and PostgreSQL policies limit every row to
                your own account.
              </p>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
