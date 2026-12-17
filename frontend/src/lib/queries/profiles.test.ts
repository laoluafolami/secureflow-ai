import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

// Replace the real client module so importing the queries never reads
// `import.meta.env` or opens a network client. Every test passes its own fake.
vi.mock("../supabaseClient", () => ({ supabase: {} }));

import { ProfileQueryError, ensureProfile, getProfile, updateProfile } from "./profiles";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_ID = "22222222-2222-4222-8222-222222222222";

const ALICE = {
  id: USER_ID,
  display_name: "Alice",
  avatar_url: null,
};

const BOB = {
  id: OTHER_ID,
  display_name: "Bob",
  avatar_url: null,
};

interface FakeError {
  message: string;
  code?: string;
}

interface FakeResult {
  data: unknown;
  error: FakeError | null;
}

interface FakeOptions {
  user?: string | null;
  authError?: FakeError | null;
  selectResult?: FakeResult;
  upsertResult?: FakeResult;
  updateResult?: FakeResult;
}

const EMPTY: FakeResult = { data: null, error: null };

function createFakeClient(options: FakeOptions = {}) {
  const calls = {
    authCalls: 0,
    tables: [] as string[],
    selects: [] as string[],
    filters: [] as Array<{ column: string; value: unknown }>,
    upserts: [] as Array<{ values: Record<string, unknown>; options: unknown }>,
    updates: [] as Array<Record<string, unknown>>,
  };

  const userId = options.user === undefined ? USER_ID : options.user;
  const selectResult = options.selectResult ?? EMPTY;
  const upsertResult = options.upsertResult ?? EMPTY;
  const updateResult = options.updateResult ?? EMPTY;

  const client = {
    auth: {
      getUser: async () => {
        calls.authCalls += 1;
        return {
          data: { user: userId === null ? null : { id: userId } },
          error: options.authError ?? null,
        };
      },
    },
    from: (table: string) => {
      calls.tables.push(table);
      let current = selectResult;

      const builder = {
        select: (columns?: string) => {
          if (columns !== undefined) {
            calls.selects.push(columns);
          }
          return builder;
        },
        eq: (column: string, value: unknown) => {
          calls.filters.push({ column, value });
          return builder;
        },
        maybeSingle: async () => current,
        upsert: (values: Record<string, unknown>, upsertOptions: unknown) => {
          calls.upserts.push({ values, options: upsertOptions });
          current = upsertResult;
          return builder;
        },
        update: (values: Record<string, unknown>) => {
          calls.updates.push(values);
          current = updateResult;
          return builder;
        },
      };

      return builder;
    },
  };

  return { client: client as unknown as SupabaseClient, calls };
}

async function expectProfileError(promise: Promise<unknown>): Promise<ProfileQueryError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(ProfileQueryError);
    return error as ProfileQueryError;
  }

  throw new Error("Expected the query to reject with a ProfileQueryError.");
}

describe("getProfile", () => {
  it("returns the signed-in user's own profile", async () => {
    const { client, calls } = createFakeClient({ selectResult: { data: ALICE, error: null } });

    await expect(getProfile(client)).resolves.toEqual(ALICE);

    expect(calls.tables).toEqual(["profiles"]);
    expect(calls.filters).toEqual([{ column: "id", value: USER_ID }]);
  });

  it("returns null when the user has no profile yet", async () => {
    const { client } = createFakeClient({ selectResult: { data: null, error: null } });

    await expect(getProfile(client)).resolves.toBeNull();
  });

  it("rejects when there is no authenticated user", async () => {
    const { client, calls } = createFakeClient({ user: null });

    const error = await expectProfileError(getProfile(client));

    expect(error.code).toBe("not_authenticated");
    expect(calls.tables).toEqual([]);
  });

  it("rejects when the session cannot be verified", async () => {
    const { client } = createFakeClient({
      authError: { message: "invalid JWT: signature mismatch" },
    });

    const error = await expectProfileError(getProfile(client));

    expect(error.code).toBe("not_authenticated");
    expect(error.message).not.toContain("signature mismatch");
  });

  it("rejects a row that belongs to another user", async () => {
    const { client } = createFakeClient({ selectResult: { data: BOB, error: null } });

    const error = await expectProfileError(getProfile(client));

    expect(error.code).toBe("invalid_data");
    expect(error.message).toContain("signed-in user");
  });

  it("rejects a row with an unexpected shape", async () => {
    const { client } = createFakeClient({
      selectResult: { data: { id: USER_ID, display_name: "Alice" }, error: null },
    });

    const error = await expectProfileError(getProfile(client));

    expect(error.code).toBe("invalid_data");
  });

  it("wraps a database error with a safe message", async () => {
    const { client } = createFakeClient({
      selectResult: { data: null, error: { message: "permission denied for table profiles" } },
    });

    const error = await expectProfileError(getProfile(client));

    expect(error.code).toBe("query_failed");
    expect(error.message).toBe("Unable to load your profile.");
    expect(error.message).not.toContain("permission denied");
    expect(error.cause).toMatchObject({ message: "permission denied for table profiles" });
  });

  it("maps an RLS rejection to a permission-safe message", async () => {
    const { client } = createFakeClient({
      selectResult: { data: null, error: { message: "new row violates RLS", code: "42501" } },
    });

    const error = await expectProfileError(getProfile(client));

    expect(error.code).toBe("query_failed");
    expect(error.message).toBe("You do not have permission to access this profile.");
  });
});

describe("ensureProfile", () => {
  it("inserts the signed-in user's profile with the supplied display name", async () => {
    const { client, calls } = createFakeClient({
      selectResult: { data: ALICE, error: null },
      upsertResult: { data: { id: USER_ID }, error: null },
    });

    await expect(ensureProfile({ display_name: "Alice" }, client)).resolves.toEqual(ALICE);

    expect(calls.upserts).toEqual([
      { values: { id: USER_ID, display_name: "Alice" }, options: { onConflict: "id", ignoreDuplicates: true } },
    ]);
    expect(calls.updates).toEqual([]);
  });

  it("sends only the id when no optional fields are supplied", async () => {
    const { client, calls } = createFakeClient({
      selectResult: {
        data: { id: USER_ID, display_name: null, avatar_url: null },
        error: null,
      },
    });

    await ensureProfile({}, client);

    expect(calls.upserts).toEqual([
      { values: { id: USER_ID }, options: { onConflict: "id", ignoreDuplicates: true } },
    ]);
  });

  it("is idempotent and never overwrites an existing profile", async () => {
    const { client, calls } = createFakeClient({
      selectResult: { data: ALICE, error: null },
      upsertResult: { data: null, error: null },
    });

    await ensureProfile({ display_name: "Mallory" }, client);
    await ensureProfile({ display_name: "Mallory" }, client);

    expect(calls.upserts).toHaveLength(2);
    expect(calls.upserts.every((call) => call.options !== undefined)).toBe(true);
    expect(calls.updates).toEqual([]);
    expect(calls.selects).toEqual(["id", "id, display_name, avatar_url", "id", "id, display_name, avatar_url"]);
  });

  it("rejects a blank or over-long display name before any request", async () => {
    const blank = createFakeClient();
    const blankError = await expectProfileError(ensureProfile({ display_name: "   " }, blank.client));
    expect(blankError.code).toBe("invalid_input");

    const long = createFakeClient();
    const longError = await expectProfileError(
      ensureProfile({ display_name: "a".repeat(81) }, long.client),
    );
    expect(longError.code).toBe("invalid_input");
    expect(longError.message).toContain("80 characters");

    expect(blank.calls.upserts).toEqual([]);
    expect(blank.calls.authCalls).toBe(0);
    expect(long.calls.upserts).toEqual([]);
  });

  it("wraps an insert error", async () => {
    const { client, calls } = createFakeClient({
      upsertResult: { data: null, error: { message: "duplicate key value", code: "23505" } },
    });

    const error = await expectProfileError(ensureProfile({ display_name: "Alice" }, client));

    expect(error.code).toBe("query_failed");
    expect(error.message).toBe("Unable to create your profile.");
    expect(calls.selects).toEqual(["id"]);
  });

  it("fails safely when the row is still absent after the insert", async () => {
    const { client } = createFakeClient({
      selectResult: { data: null, error: null },
      upsertResult: { data: null, error: null },
    });

    const error = await expectProfileError(ensureProfile({}, client));

    expect(error.code).toBe("profile_not_found");
  });

  it("rejects when there is no authenticated user", async () => {
    const { client, calls } = createFakeClient({ user: null });

    const error = await expectProfileError(ensureProfile({}, client));

    expect(error.code).toBe("not_authenticated");
    expect(calls.upserts).toEqual([]);
  });
});

describe("updateProfile", () => {
  it("updates the signed-in user's own row and returns the persisted value", async () => {
    const updated = { id: USER_ID, display_name: "Alice Updated", avatar_url: null };
    const { client, calls } = createFakeClient({
      updateResult: { data: updated, error: null },
    });

    await expect(updateProfile({ display_name: "Alice Updated" }, client)).resolves.toEqual(
      updated,
    );

    expect(calls.updates).toEqual([{ display_name: "Alice Updated" }]);
    expect(calls.filters).toEqual([{ column: "id", value: USER_ID }]);
  });

  it("sends only the supplied fields, including an explicit null", async () => {
    const { client, calls } = createFakeClient({
      updateResult: { data: { id: USER_ID, display_name: "Alice", avatar_url: null }, error: null },
    });

    await updateProfile({ avatar_url: null }, client);

    expect(calls.updates).toEqual([{ avatar_url: null }]);
  });

  it("rejects an empty update or unknown-only fields before any request", async () => {
    const { client, calls } = createFakeClient();

    const error = await expectProfileError(updateProfile({}, client));

    expect(error.code).toBe("invalid_input");
    expect(calls.authCalls).toBe(0);
    expect(calls.updates).toEqual([]);
  });

  it("rejects an invalid display name or avatar URL", async () => {
    const { client } = createFakeClient();

    await expect(expectProfileError(updateProfile({ display_name: "  " }, client))).resolves.toHaveProperty(
      "code",
      "invalid_input",
    );
    await expect(
      expectProfileError(updateProfile({ avatar_url: "javascript:alert(1)" }, client)),
    ).resolves.toHaveProperty("code", "invalid_input");
  });

  it("fails safely when no profile row was updated", async () => {
    const { client } = createFakeClient({ updateResult: { data: null, error: null } });

    const error = await expectProfileError(updateProfile({ display_name: "Alice" }, client));

    expect(error.code).toBe("profile_not_found");
  });

  it("maps an RLS rejection on update", async () => {
    const { client } = createFakeClient({
      updateResult: { data: null, error: { message: "permission denied", code: "42501" } },
    });

    const error = await expectProfileError(updateProfile({ display_name: "Alice" }, client));

    expect(error.code).toBe("query_failed");
    expect(error.message).toBe("You do not have permission to access this profile.");
  });

  it("rejects when there is no authenticated user", async () => {
    const { client, calls } = createFakeClient({ user: null });

    const error = await expectProfileError(updateProfile({ display_name: "Alice" }, client));

    expect(error.code).toBe("not_authenticated");
    expect(calls.updates).toEqual([]);
  });
});
