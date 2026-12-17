import { useState } from "react";
import { Link } from "react-router-dom";

import { Alert } from "../../../components/Alert";
import { Button } from "../../../components/Button";
import { IconArrowRight, IconLogOut, IconMoon, IconShield, IconSun } from "../../../components/icons";
import { useTheme, type ThemePreference } from "../../../app/ThemeProvider";
import { useAuth } from "../../auth/AuthProvider";
import { ProfileForm } from "../../profile/ProfileForm";
import { PageHeader, Panel, PreviewBadge } from "../components/primitives";
import type { Profile } from "../../../lib/schemas/profile";

const THEME_OPTIONS: readonly {
  readonly value: ThemePreference;
  readonly label: string;
  readonly icon: typeof IconSun | null;
}[] = [
  { value: "light", label: "Light", icon: IconSun },
  { value: "dark", label: "Dark", icon: IconMoon },
  { value: "system", label: "System", icon: null },
];

function joinedDate(iso: string | undefined): string {
  if (!iso) {
    return "Unknown";
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return "Unknown";
  }
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(date);
}

/**
 * Settings — real account data and theme preference, plus an explicitly
 * disabled organisation section for the next phase.
 *
 * Account editing reuses the T6 `ProfileForm` and the provider's
 * `applyProfile`, so there is one profile write path in the product.
 */
export function SettingsPage() {
  const { user, profile, signOut, applyProfile } = useAuth();
  const { preference, resolved, setPreference } = useTheme();
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState<string | null>(null);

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
    <>
      <PageHeader
        eyebrow="Settings"
        title="Workspace preferences"
        description="Your account, the interface theme and the organisation surface that arrives with Phase 2."
      />

      <div className="settings-grid">
        <Panel
          className="span-7"
          eyebrow="Appearance"
          title="Theme"
          meta={`${resolved === "dark" ? "Dark" : "Light"} right now`}
        >
          <p className="settings-copy">
            Both themes are designed separately. System follows your operating
            system and keeps following it until you choose a theme.
          </p>
          <div className="theme-options" role="group" aria-label="Theme preference">
            {THEME_OPTIONS.map((option) => {
              const Icon = option.icon;
              return (
                <button
                  key={option.value}
                  type="button"
                  className={`theme-option${preference === option.value ? " is-active" : ""}`}
                  aria-pressed={preference === option.value}
                  onClick={() => setPreference(option.value)}
                >
                  <span className="theme-option__preview" aria-hidden="true">
                    {Icon ? <Icon /> : <span className="theme-option__auto">A</span>}
                  </span>
                  <span className="theme-option__label">{option.label}</span>
                  <span className="theme-option__state">
                    {preference === option.value ? "Selected" : "\u00A0"}
                  </span>
                </button>
              );
            })}
          </div>
        </Panel>

        <Panel
          className="span-5"
          eyebrow="Session"
          title="Sign out"
          meta="Supabase Auth"
        >
          <p className="settings-copy">
            Signing out clears the session and the local query cache. You will be
            returned to the sign-in screen.
          </p>
          {signOutError ? <Alert>{signOutError}</Alert> : null}
          <Button
            variant="danger"
            onClick={handleSignOut}
            loading={signingOut}
            loadingLabel="Signing out…"
            icon={<IconLogOut />}
          >
            Sign out of this browser
          </Button>
          <p className="panel__note panel__note--inline">
            <IconShield /> Sessions are issued by Supabase Auth; Row Level Security
            authorises every request.
          </p>
        </Panel>

        <Panel
          className="span-12"
          eyebrow="Account"
          title="Profile"
          meta={email}
          action={
            editing ? null : (
              <div className="panel__actions">
                <Link to="/profile" className="text-link">
                  Full profile page <IconArrowRight />
                </Link>
                <Button
                  variant="ghost"
                  onClick={() => {
                    setEditing(true);
                    setSaved(false);
                  }}
                >
                  Edit profile
                </Button>
              </div>
            )
          }
        >
          {saved ? (
            <p className="save-toast" role="status">
              Profile saved
            </p>
          ) : null}

          {editing && profile ? (
            <ProfileForm
              profile={profile}
              onSaved={handleSaved}
              onCancel={() => setEditing(false)}
            />
          ) : (
            <dl className="settings-account">
              <div>
                <dt>Display name</dt>
                <dd>{profile?.display_name || "Not set"}</dd>
              </div>
              <div>
                <dt>Email</dt>
                <dd>{email}</dd>
              </div>
              <div>
                <dt>Member since</dt>
                <dd>{joinedDate(user?.created_at)}</dd>
              </div>
              <div>
                <dt>Account ID</dt>
                <dd className="detail-grid__mono">{user?.id ?? "Unavailable"}</dd>
              </div>
              <div>
                <dt>Avatar URL</dt>
                <dd className="settings-account__wrap">{profile?.avatar_url ?? "Not set"}</dd>
              </div>
            </dl>
          )}
        </Panel>

        <Panel
          className="span-12 org-panel"
          eyebrow="Organisation"
          title="Teams, roles and shared repositories"
          meta={<PreviewBadge>Planned · Phase 2</PreviewBadge>}
        >
          <p className="settings-copy">
            Organisation creation, membership, roles and shared policy evaluation
            are a later phase. The controls below are disabled so this screen is
            not mistaken for working configuration.
          </p>
          <div className="org-form" aria-disabled="true">
            <div className="org-form__field">
              <span className="field__label">Organisation name</span>
              <span className="org-form__input">Personal workspace</span>
            </div>
            <div className="org-form__field">
              <span className="field__label">Members</span>
              <span className="org-form__input">1 · you</span>
            </div>
            <div className="org-form__field">
              <span className="field__label">Default role</span>
              <span className="org-form__input">Owner</span>
            </div>
            <div className="org-form__field org-form__field--wide">
              <span className="field__label">Policy gate</span>
              <span className="org-form__input">
                Not configured — policy evaluation ships with the CI gate phase
              </span>
            </div>
          </div>
          <Button variant="primary" disabled title="Organisation configuration is a later phase">
            Create organisation
          </Button>
        </Panel>
      </div>
    </>
  );
}
