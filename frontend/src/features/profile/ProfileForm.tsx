import { useState, type FormEvent } from "react";

import { Alert } from "../../components/Alert";
import { Button } from "../../components/Button";
import { Field } from "../../components/Field";
import { IconCheck } from "../../components/icons";
import { ProfileQueryError, updateProfile } from "../../lib/queries/profiles";
import {
  AVATAR_URL_MAX_LENGTH,
  DISPLAY_NAME_MAX_LENGTH,
  profileUpdateSchema,
  type Profile,
} from "../../lib/schemas/profile";
import { zodFieldErrors, type FieldErrors } from "../../lib/zodFieldErrors";
import { useAuth } from "../auth/AuthProvider";

const SAVE_ERROR = "We could not save your profile. Try again.";

/**
 * Profile edit form (plan T6).
 *
 * Writes go through the existing `updateProfile()` query, which validates again
 * and relies on the `profiles_update_own` RLS policy for authorisation. The
 * returned row is handed back to `AuthProvider` so the rest of the UI shows the
 * saved name immediately instead of a stale cache.
 */
export function ProfileForm({
  profile,
  onSaved,
  onCancel,
}: {
  readonly profile: Profile;
  readonly onSaved: (profile: Profile) => void;
  readonly onCancel: () => void;
}) {
  const { applyProfile } = useAuth();
  const [displayName, setDisplayName] = useState(profile.display_name ?? "");
  const [avatarUrl, setAvatarUrl] = useState(profile.avatar_url ?? "");
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) {
      return;
    }

    const trimmedAvatar = avatarUrl.trim();
    const parsed = profileUpdateSchema.safeParse({
      display_name: displayName.trim(),
      avatar_url: trimmedAvatar.length === 0 ? null : trimmedAvatar,
    });

    if (!parsed.success) {
      // Field-level schemas give the same wording the inputs use for hints.
      setFieldErrors(zodFieldErrors(parsed.error.issues));
      setFormError(null);
      return;
    }

    setFieldErrors({});
    setFormError(null);
    setSaving(true);

    try {
      const updated = await updateProfile(parsed.data);
      applyProfile(updated);
      onSaved(updated);
    } catch (error) {
      setFormError(error instanceof ProfileQueryError ? error.message : SAVE_ERROR);
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="profile-form" onSubmit={handleSubmit} noValidate>
      {formError ? <Alert>{formError}</Alert> : null}

      <Field
        id="profile-display-name"
        label="Display name"
        name="displayName"
        autoComplete="name"
        maxLength={DISPLAY_NAME_MAX_LENGTH}
        value={displayName}
        disabled={saving}
        error={fieldErrors.display_name}
        hint={`Shown across your workspace. Up to ${DISPLAY_NAME_MAX_LENGTH} characters.`}
        onChange={(event) => {
          setDisplayName(event.target.value);
          setFormError(null);
        }}
      />

      <Field
        id="profile-avatar-url"
        label="Avatar URL"
        name="avatarUrl"
        type="url"
        autoComplete="url"
        maxLength={AVATAR_URL_MAX_LENGTH}
        placeholder="https://example.com/avatar.png"
        value={avatarUrl}
        disabled={saving}
        error={fieldErrors.avatar_url}
        hint="Optional. An absolute http(s) link; uploads arrive in a later phase."
        onChange={(event) => {
          setAvatarUrl(event.target.value);
          setFormError(null);
        }}
      />

      <div className="profile-form__actions">
        <Button
          type="submit"
          loading={saving}
          loadingLabel="Saving…"
          icon={<IconCheck />}
        >
          Save changes
        </Button>
        <Button type="button" variant="quiet" onClick={onCancel} disabled={saving}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
