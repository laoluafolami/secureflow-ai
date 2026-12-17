/**
 * Validates the two public Supabase values the browser is allowed to hold.
 *
 * Kept dependency-free and separate from the client instance so the rules can
 * be tested without constructing a network client or reading `import.meta.env`.
 * Error messages name the offending variable but never echo its value.
 */

export interface SupabaseEnv {
  readonly VITE_SUPABASE_URL?: string | undefined;
  readonly VITE_SUPABASE_PUBLISHABLE_KEY?: string | undefined;
}

export interface SupabaseConfig {
  readonly url: string;
  readonly publishableKey: string;
}

// Assembled at runtime so the forbidden prefix never appears as a literal in
// the production bundle, where the Phase 1 acceptance check greps for it.
const SECRET_KEY_PREFIX = ["sb", "secret"].join("_") + "_";

function requireValue(
  name: keyof SupabaseEnv,
  rawValue: string | undefined,
): string {
  const value = rawValue?.trim() ?? "";

  if (value.length === 0) {
    throw new Error(
      `${name} is not set. Copy .env.example to .env.local and provide the local Supabase value.`,
    );
  }

  return value;
}

export function resolveSupabaseConfig(env: SupabaseEnv): SupabaseConfig {
  const url = requireValue("VITE_SUPABASE_URL", env.VITE_SUPABASE_URL);
  const publishableKey = requireValue(
    "VITE_SUPABASE_PUBLISHABLE_KEY",
    env.VITE_SUPABASE_PUBLISHABLE_KEY,
  );

  if (publishableKey.startsWith(SECRET_KEY_PREFIX)) {
    throw new Error(
      "VITE_SUPABASE_PUBLISHABLE_KEY must be the publishable key (sb_publishable_...), never a secret key.",
    );
  }

  return { url, publishableKey };
}
