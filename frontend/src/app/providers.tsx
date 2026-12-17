import { QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";

import { AuthProvider } from "../features/auth/AuthProvider";
import { OrganisationProvider } from "../features/organisations/OrganisationProvider";
import { ThemeProvider } from "./ThemeProvider";
import { queryClient } from "./queryClient";

/**
 * Application-wide providers (plan T5/T6; architecture §6).
 *
 * Order is deliberate:
 * - `ThemeProvider` is outermost: it only owns the document theme attribute;
 * - `QueryClientProvider` is next because `AuthProvider` clears the shared
 *   cache on sign-out and on every change of signed-in user;
 * - `AuthProvider` wraps the router so every guard and page reads one session
 *   source, and nothing else establishes a second session subscription.
 */
export function AppProviders({ children }: { readonly children: ReactNode }) {
  return (
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <OrganisationProvider>{children}</OrganisationProvider>
        </AuthProvider>
      </QueryClientProvider>
    </ThemeProvider>
  );
}
