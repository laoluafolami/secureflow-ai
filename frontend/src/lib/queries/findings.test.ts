import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

// Replace the real client module so importing the queries never reads
// `import.meta.env` or opens a network client. Every test passes its own fake.
vi.mock("../supabaseClient", () => ({ supabase: {} }));

import { FindingQueryError, listFindings, transitionFinding } from "./findings";

const ORG_ID = "11111111-1111-4111-8111-111111111111";
const FINDING_ID = "22222222-2222-4222-8222-222222222222";

const FINDING_ROW = {
  id: FINDING_ID,
  org_id: ORG_ID,
  project_id: "33333333-3333-4333-8333-333333333333",
  scanner_id: "semgrep",
  rule_id: "sql-injection",
  category: "injection",
  severity: "high",
  raw_severity: "ERROR",
  confidence: "high",
  title: "SQL injection",
  status: "open",
  first_seen_scan_id: "44444444-4444-4444-8444-444444444444",
  last_seen_scan_id: "44444444-4444-4444-8444-444444444444",
  resolved_at: null,
  created_at: "2026-12-11T00:00:00Z",
  updated_at: "2026-12-11T00:00:00Z",
};

interface FakeOptions {
  user?: string | null;
  rows?: unknown[];
  selectError?: { message: string; code?: string } | null;
  rpcResult?: string;
  rpcError?: { message: string; code?: string } | null;
}

function createFakeClient(options: FakeOptions = {}) {
  const calls = {
    tables: [] as string[],
    filters: [] as Array<{ column: string; value: unknown }>,
    rpc: [] as Array<{ name: string; args: Record<string, unknown> }>,
  };
  const builder = {
    select: () => builder,
    eq: (column: string, value: unknown) => {
      calls.filters.push({ column, value });
      return builder;
    },
    order: () => builder,
    limit: () => builder,
    then: (resolve: (value: unknown) => void) =>
      resolve({
        data: options.rows ?? [FINDING_ROW],
        error: options.selectError ?? null,
      }),
  };
  const client = {
    auth: {
      getUser: async () => ({
        data: { user: options.user === null ? null : { id: "user-1" } },
        error: null,
      }),
    },
    from: (table: string) => {
      calls.tables.push(table);
      return builder;
    },
    rpc: async (name: string, args: Record<string, unknown>) => {
      calls.rpc.push({ name, args });
      return {
        data: options.rpcResult ?? "accepted",
        error: options.rpcError ?? null,
      };
    },
  };
  return { client: client as unknown as SupabaseClient, calls };
}

describe("listFindings", () => {
  it("loads findings for the organisation under RLS", async () => {
    const { client, calls } = createFakeClient();
    const findings = await listFindings(ORG_ID, client);
    expect(findings).toHaveLength(1);
    expect(findings[0]?.rule_id).toBe("sql-injection");
    expect(calls.tables).toEqual(["findings"]);
    expect(calls.filters).toEqual([{ column: "org_id", value: ORG_ID }]);
  });

  it("rejects rows that do not match the schema", async () => {
    const { client } = createFakeClient({ rows: [{ id: "nope" }] });
    await expect(listFindings(ORG_ID, client)).rejects.toMatchObject({
      code: "invalid_data",
    });
  });

  it("requires an authenticated user", async () => {
    const { client } = createFakeClient({ user: null });
    await expect(listFindings(ORG_ID, client)).rejects.toBeInstanceOf(
      FindingQueryError,
    );
  });
});

describe("transitionFinding", () => {
  it("calls the transition_finding RPC with the reason", async () => {
    const { client, calls } = createFakeClient();
    const status = await transitionFinding(
      { id: FINDING_ID, status: "open" },
      "accepted",
      "Compensating control in place",
      client,
    );
    expect(status).toBe("accepted");
    expect(calls.rpc).toEqual([
      {
        name: "transition_finding",
        args: {
          p_finding: FINDING_ID,
          p_to_status: "accepted",
          p_reason: "Compensating control in place",
        },
      },
    ]);
  });

  it("refuses to accept a risk without a reason before calling the RPC", async () => {
    const { client, calls } = createFakeClient();
    await expect(
      transitionFinding({ id: FINDING_ID, status: "open" }, "accepted", "  ", client),
    ).rejects.toMatchObject({ code: "invalid_input" });
    expect(calls.rpc).toEqual([]);
  });

  it("refuses transitions the RPC matrix does not allow", async () => {
    const { client, calls } = createFakeClient();
    await expect(
      transitionFinding({ id: FINDING_ID, status: "fixed" }, "accepted", "x", client),
    ).rejects.toMatchObject({ code: "invalid_input" });
    expect(calls.rpc).toEqual([]);
  });

  it("maps permission errors to a friendly message", async () => {
    const { client } = createFakeClient({
      rpcError: { message: "permission denied", code: "42501" },
    });
    await expect(
      transitionFinding({ id: FINDING_ID, status: "open" }, "fixed", "", client),
    ).rejects.toMatchObject({
      code: "query_failed",
      message: expect.stringContaining("permission"),
    });
  });
});
