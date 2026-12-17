import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import {
  createOrganisation as createOrganisationRpc,
  deleteOrganisation as deleteOrganisationRpc,
  ensurePersonalOrganisation,
  getMyMemberships,
} from "../../lib/queries/organisations";
import type { MyMembership, Organisation } from "../../lib/schemas/organisation";
import { useAuth } from "../auth/AuthProvider";

/**
 * Workspace (organisation) context (Phase 2 P2.5/P2.6).
 *
 * When a session becomes authenticated the provider provisions the caller's
 * personal organisation (idempotent RPC) and loads their memberships. The
 * current organisation is the persisted selection when it is still an active
 * membership, otherwise the personal organisation, otherwise the first
 * active membership. Later phases scope every query by `currentOrgId`.
 *
 * This is a convenience layer only: RLS and the RPC guards remain the
 * security boundary, and a stale generation from a previous user is dropped.
 */

const STORAGE_KEY = "secureflow.currentOrgId";

export interface OrganisationContextValue {
  readonly status: "loading" | "ready" | "error" | "signed_out";
  readonly memberships: readonly MyMembership[];
  readonly currentOrgId: string | null;
  readonly currentOrganisation: Organisation | null;
  readonly currentMembership: MyMembership | null;
  readonly error: string | null;
  selectOrganisation(orgId: string): void;
  createOrganisation(name: string): Promise<string>;
  deleteOrganisation(orgId: string): Promise<void>;
  refresh(): Promise<void>;
}

const OrganisationContext = createContext<OrganisationContextValue | undefined>(
  undefined,
);

function readStoredOrgId(): string | null {
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

function storeOrgId(orgId: string | null): void {
  try {
    if (orgId) {
      window.localStorage.setItem(STORAGE_KEY, orgId);
    } else {
      window.localStorage.removeItem(STORAGE_KEY);
    }
  } catch {
    // Storage is a convenience; the personal-org fallback still applies.
  }
}

function pickCurrent(
  memberships: readonly MyMembership[],
  preferredId: string | null,
): string | null {
  const active = memberships.filter((m) => m.status === "active");
  if (preferredId && active.some((m) => m.org_id === preferredId)) {
    return preferredId;
  }
  const personal = active.find((m) => m.organisation.is_personal);
  return personal?.org_id ?? active[0]?.org_id ?? null;
}

export function OrganisationProvider({ children }: { readonly children: ReactNode }) {
  const { status: authStatus, user } = useAuth();
  const userId = user?.id ?? null;
  const [memberships, setMemberships] = useState<readonly MyMembership[]>([]);
  const [currentOrgId, setCurrentOrgId] = useState<string | null>(null);
  const [status, setStatus] = useState<OrganisationContextValue["status"]>("loading");
  const [error, setError] = useState<string | null>(null);
  const generationRef = useRef(0);

  const load = useCallback(async () => {
    const generation = ++generationRef.current;
    setStatus("loading");
    try {
      await ensurePersonalOrganisation();
      if (generation !== generationRef.current) return;
      const mine = await getMyMemberships();
      if (generation !== generationRef.current) return;
      const picked = pickCurrent(mine, readStoredOrgId());
      setMemberships(mine);
      setCurrentOrgId(picked);
      storeOrgId(picked);
      setError(null);
      setStatus("ready");
    } catch (loadError) {
      if (generation !== generationRef.current) return;
      setStatus("error");
      setError(
        loadError instanceof Error
          ? loadError.message
          : "Your organisations could not be loaded. Try again.",
      );
    }
  }, []);

  useEffect(() => {
    if (authStatus === "authenticated" && userId) {
      void load();
    } else if (authStatus === "unauthenticated") {
      generationRef.current += 1;
      setMemberships([]);
      setCurrentOrgId(null);
      setStatus("signed_out");
      setError(null);
    }
  }, [authStatus, userId, load]);

  const selectOrganisation = useCallback((orgId: string) => {
    setCurrentOrgId(orgId);
    storeOrgId(orgId);
  }, []);

  const createOrganisation = useCallback(
    async (name: string): Promise<string> => {
      const orgId = await createOrganisationRpc({ name });
      await load();
      selectOrganisation(orgId);
      return orgId;
    },
    [load, selectOrganisation],
  );

  const deleteOrganisation = useCallback(
    async (orgId: string): Promise<void> => {
      await deleteOrganisationRpc(orgId);
      if (currentOrgId === orgId) {
        storeOrgId(null);
      }
      await load();
    },
    [currentOrgId, load],
  );

  const value = useMemo<OrganisationContextValue>(() => {
    const currentMembership =
      memberships.find((m) => m.org_id === currentOrgId) ?? null;
    return {
      status,
      memberships,
      currentOrgId,
      currentOrganisation: currentMembership?.organisation ?? null,
      currentMembership,
      error,
      selectOrganisation,
      createOrganisation,
      deleteOrganisation,
      refresh: load,
    };
  }, [
    status,
    memberships,
    currentOrgId,
    error,
    selectOrganisation,
    createOrganisation,
    deleteOrganisation,
    load,
  ]);

  return (
    <OrganisationContext.Provider value={value}>
      {children}
    </OrganisationContext.Provider>
  );
}

export function useOrganisation(): OrganisationContextValue {
  const value = useContext(OrganisationContext);
  if (!value) {
    throw new Error("useOrganisation must be used inside OrganisationProvider");
  }
  return value;
}
