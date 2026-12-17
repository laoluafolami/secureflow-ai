import { createClient } from "@supabase/supabase-js";

import { resolveSupabaseConfig } from "./supabaseConfig";

/**
 * The single browser Supabase client (architecture §6).
 *
 * Holds only the publishable key: it is safe in the bundle and maps to the
 * `anon` database role, so every query is subject to RLS. The service-role
 * (secret) key must never be imported here or exposed through a `VITE_` name.
 */
const config = resolveSupabaseConfig(import.meta.env);

export const supabase = createClient(config.url, config.publishableKey);
