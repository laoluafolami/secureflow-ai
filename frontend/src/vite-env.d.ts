/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Local or project Supabase API origin, e.g. http://127.0.0.1:54321. */
  readonly VITE_SUPABASE_URL: string;
  /** Publishable key only (sb_publishable_...). Never a secret key. */
  readonly VITE_SUPABASE_PUBLISHABLE_KEY: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
