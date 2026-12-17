import { QueryClient } from "@tanstack/react-query";

/**
 * The single TanStack Query cache (architecture §6).
 *
 * Query keys and queries arrive in later tasks; T4 owns the lifecycle rule:
 * the cache must be cleared on sign-out and whenever the signed-in user
 * changes, so one account's server data can never be shown to another.
 */
export const queryClient = new QueryClient();
