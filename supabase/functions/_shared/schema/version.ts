/**
 * Canonical schema marker shared by the GitHub Action serializer and the
 * Edge Function deserializer.
 *
 * Portable TypeScript only: no `node:` imports and no Deno globals, so the
 * module type-checks under both `tsc` and `deno check`.
 */
export const SHARED_SCHEMA_VERSION = 1 as const;

export type SharedSchemaVersion = typeof SHARED_SCHEMA_VERSION;

export function isSupportedSchemaVersion(
  value: unknown,
): value is SharedSchemaVersion {
  return value === SHARED_SCHEMA_VERSION;
}
