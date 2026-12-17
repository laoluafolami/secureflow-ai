import { z } from "zod";

/**
 * Zod schemas for `public.profiles` (architecture §7.4; migration
 * `20261209010000_create_public_profiles.sql`).
 *
 * The database is the security boundary: RLS restricts every row to
 * `id = auth.uid()`. These schemas are the application data boundary — they
 * validate what the app sends and what PostgREST returns, and they are the
 * single source of the profile TypeScript types.
 */

/** Matches the `text` column; a deliberate product limit, not a DB constraint. */
export const DISPLAY_NAME_MAX_LENGTH = 80;

/** Keeps a stored avatar link to a sane size for `avatar_url text`. */
export const AVATAR_URL_MAX_LENGTH = 2048;

export const profileIdSchema = z.uuid();

/**
 * The row as PostgREST returns it. `display_name` and `avatar_url` are
 * nullable columns, so `null` is valid here but a missing key is not.
 */
export const profileRowSchema = z.object({
  id: profileIdSchema,
  display_name: z.string().nullable(),
  avatar_url: z.string().nullable(),
});

/**
 * A stored display name: trimmed, non-blank, bounded. `null` is allowed on the
 * column, so callers choose that explicitly rather than sending "".
 */
export const displayNameSchema = z
  .string()
  .trim()
  .min(1, "Display name cannot be blank.")
  .max(
    DISPLAY_NAME_MAX_LENGTH,
    `Display name must be ${DISPLAY_NAME_MAX_LENGTH} characters or fewer.`,
  );

/** An avatar link: absolute http(s) URL, trimmed and bounded. */
export const avatarUrlSchema = z
  .string()
  .trim()
  .max(
    AVATAR_URL_MAX_LENGTH,
    `Avatar URL must be ${AVATAR_URL_MAX_LENGTH} characters or fewer.`,
  )
  .pipe(z.httpUrl("Avatar URL must be an absolute http or https URL."));

/**
 * Input accepted when creating a profile. Both fields are optional because the
 * columns are nullable; unknown keys are stripped rather than stored.
 */
export const profileCreateSchema = z.object({
  display_name: displayNameSchema.nullable().optional(),
  avatar_url: avatarUrlSchema.nullable().optional(),
});

/**
 * Input accepted when updating a profile. At least one known field is
 * required, otherwise the call would be a no-op update.
 */
export const profileUpdateSchema = z
  .object({
    display_name: displayNameSchema.nullable().optional(),
    avatar_url: avatarUrlSchema.nullable().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: "At least one profile field is required.",
  });

/** A `public.profiles` row. */
export type Profile = z.infer<typeof profileRowSchema>;

/** Optional fields supplied when creating the signed-in user's profile. */
export type ProfileCreateInput = z.infer<typeof profileCreateSchema>;

/** A validated partial update to the signed-in user's profile. */
export type ProfileUpdateInput = z.infer<typeof profileUpdateSchema>;
