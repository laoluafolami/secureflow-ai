import type { AuthError, PostgrestError, SupabaseClient } from "@supabase/supabase-js";

import {
  profileCreateSchema,
  profileIdSchema,
  profileRowSchema,
  profileUpdateSchema,
  type Profile,
  type ProfileCreateInput,
  type ProfileUpdateInput,
} from "../schemas/profile";
import { supabase } from "../supabaseClient";

/**
 * Profile reads and writes (architecture §6, §7.4; plan T3).
 *
 * Every call runs on the shared browser client with the user's own JWT, so the
 * `profiles_*_own` RLS policies are the access-control boundary. Nothing here
 * accepts a caller-supplied user id: the id always comes from the verified
 * session, which makes cross-user reads or writes impossible by construction.
 * No service-role client, RPC, trigger or `SECURITY DEFINER` function is used.
 */

const PROFILES_TABLE = "profiles";
const PROFILE_COLUMNS = "id, display_name, avatar_url";

export type ProfileErrorCode =
  | "not_authenticated"
  | "invalid_input"
  | "query_failed"
  | "invalid_data"
  | "profile_not_found";

/**
 * The only error type these queries throw. Messages are safe for display and
 * never include the raw database message; the original Supabase error is kept
 * as `cause` for diagnostics.
 */
export class ProfileQueryError extends Error {
  readonly code: ProfileErrorCode;

  constructor(code: ProfileErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "ProfileQueryError";
    this.code = code;
  }
}

function authErrorToProfileError(error: AuthError): ProfileQueryError {
  return new ProfileQueryError(
    "not_authenticated",
    "Your session could not be verified. Sign in again.",
    { cause: error },
  );
}

function queryErrorToProfileError(error: PostgrestError, action: string): ProfileQueryError {
  const message =
    error.code === "42501"
      ? "You do not have permission to access this profile."
      : `Unable to ${action} your profile.`;

  return new ProfileQueryError("query_failed", message, { cause: error });
}

const NOT_SIGNED_IN_MESSAGE = "You must be signed in to access your profile.";

/** Resolves the signed-in user's id from the verified session. */
async function requireUserId(client: SupabaseClient): Promise<string> {
  const { data, error } = await client.auth.getUser();

  if (error) {
    throw authErrorToProfileError(error);
  }

  const id = data.user?.id;
  if (!id) {
    throw new ProfileQueryError("not_authenticated", NOT_SIGNED_IN_MESSAGE);
  }

  // A malformed subject is a broken session, never a query to run with.
  if (!profileIdSchema.safeParse(id).success) {
    throw new ProfileQueryError("not_authenticated", NOT_SIGNED_IN_MESSAGE);
  }

  return id;
}

/** Validates a returned row and refuses a row that is not the caller's own. */
function parseProfileRow(row: unknown, expectedUserId: string): Profile {
  const parsed = profileRowSchema.safeParse(row);

  if (!parsed.success) {
    throw new ProfileQueryError(
      "invalid_data",
      "The profile data returned by the server was not in the expected shape.",
      { cause: parsed.error },
    );
  }

  if (parsed.data.id !== expectedUserId) {
    throw new ProfileQueryError(
      "invalid_data",
      "The server returned a profile that does not belong to the signed-in user.",
    );
  }

  return parsed.data;
}

function inputErrorMessage(error: { issues: ReadonlyArray<{ message: string }> }): string {
  return error.issues[0]?.message ?? "Profile data is invalid.";
}

/**
 * Reads the signed-in user's profile, or `null` when it does not exist yet.
 * RLS returns no row for any other user's id.
 */
export async function getProfile(client: SupabaseClient = supabase): Promise<Profile | null> {
  const userId = await requireUserId(client);

  const { data, error } = await client
    .from(PROFILES_TABLE)
    .select(PROFILE_COLUMNS)
    .eq("id", userId)
    .maybeSingle();

  if (error) {
    throw queryErrorToProfileError(error, "load");
  }

  return data === null ? null : parseProfileRow(data, userId);
}

/**
 * Creates the signed-in user's profile if it is missing and returns it.
 *
 * Idempotent by design: the insert is `ON CONFLICT (id) DO NOTHING`, so a
 * concurrent or repeated call cannot duplicate or overwrite an existing row.
 * Creation never updates a profile; use {@link updateProfile} for that.
 */
export async function ensureProfile(
  input: ProfileCreateInput = {},
  client: SupabaseClient = supabase,
): Promise<Profile> {
  const parsedInput = profileCreateSchema.safeParse(input);
  if (!parsedInput.success) {
    throw new ProfileQueryError("invalid_input", inputErrorMessage(parsedInput.error), {
      cause: parsedInput.error,
    });
  }

  const userId = await requireUserId(client);

  // Built key by key so absent optional fields keep the column default (null)
  // instead of sending an explicit `undefined`.
  const row: { id: string; display_name?: string | null; avatar_url?: string | null } = {
    id: userId,
  };
  if (parsedInput.data.display_name !== undefined) {
    row.display_name = parsedInput.data.display_name;
  }
  if (parsedInput.data.avatar_url !== undefined) {
    row.avatar_url = parsedInput.data.avatar_url;
  }

  const { error } = await client
    .from(PROFILES_TABLE)
    .upsert(row, { onConflict: "id", ignoreDuplicates: true })
    .select("id")
    .maybeSingle();

  if (error) {
    throw queryErrorToProfileError(error, "create");
  }

  const profile = await getProfile(client);
  if (profile === null) {
    throw new ProfileQueryError(
      "profile_not_found",
      "Your profile could not be created. Try again.",
    );
  }

  return profile;
}

/**
 * Updates the signed-in user's profile and returns the persisted row.
 * Validation happens before the request so a blank or over-long name never
 * reaches the database.
 */
export async function updateProfile(
  input: ProfileUpdateInput,
  client: SupabaseClient = supabase,
): Promise<Profile> {
  const parsedInput = profileUpdateSchema.safeParse(input);
  if (!parsedInput.success) {
    throw new ProfileQueryError("invalid_input", inputErrorMessage(parsedInput.error), {
      cause: parsedInput.error,
    });
  }

  // Copy only supplied fields; exactOptionalPropertyTypes forbids spreading
  // `undefined` into the patch.
  const patch: { display_name?: string | null; avatar_url?: string | null } = {};
  if (parsedInput.data.display_name !== undefined) {
    patch.display_name = parsedInput.data.display_name;
  }
  if (parsedInput.data.avatar_url !== undefined) {
    patch.avatar_url = parsedInput.data.avatar_url;
  }

  const userId = await requireUserId(client);

  const { data, error } = await client
    .from(PROFILES_TABLE)
    .update(patch)
    .eq("id", userId)
    .select(PROFILE_COLUMNS)
    .maybeSingle();

  if (error) {
    throw queryErrorToProfileError(error, "update");
  }

  if (data === null) {
    throw new ProfileQueryError(
      "profile_not_found",
      "No profile exists for the signed-in user. Create one first.",
    );
  }

  return parseProfileRow(data, userId);
}
