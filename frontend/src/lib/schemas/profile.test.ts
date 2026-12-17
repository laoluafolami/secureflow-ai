import { describe, expect, it } from "vitest";

import {
  AVATAR_URL_MAX_LENGTH,
  DISPLAY_NAME_MAX_LENGTH,
  avatarUrlSchema,
  displayNameSchema,
  profileCreateSchema,
  profileRowSchema,
  profileUpdateSchema,
} from "./profile";

const USER_ID = "11111111-1111-4111-8111-111111111111";

describe("profileRowSchema", () => {
  it("accepts a complete row", () => {
    const row = {
      id: USER_ID,
      display_name: "Alice",
      avatar_url: "https://example.test/avatar.png",
    };

    expect(profileRowSchema.parse(row)).toEqual(row);
  });

  it("accepts nullable optional columns", () => {
    expect(
      profileRowSchema.parse({ id: USER_ID, display_name: null, avatar_url: null }),
    ).toEqual({ id: USER_ID, display_name: null, avatar_url: null });
  });

  it("rejects a row with a missing column", () => {
    expect(profileRowSchema.safeParse({ id: USER_ID, display_name: "Alice" }).success).toBe(
      false,
    );
  });

  it("rejects a non-UUID id", () => {
    expect(
      profileRowSchema.safeParse({
        id: "not-a-uuid",
        display_name: null,
        avatar_url: null,
      }).success,
    ).toBe(false);
  });
});

describe("displayNameSchema", () => {
  it("trims the value", () => {
    expect(displayNameSchema.parse("  Alice  ")).toBe("Alice");
  });

  it("rejects a blank or whitespace-only name", () => {
    expect(displayNameSchema.safeParse("").success).toBe(false);
    expect(displayNameSchema.safeParse("   ").success).toBe(false);
  });

  it("rejects a name over the maximum length", () => {
    expect(displayNameSchema.safeParse("a".repeat(DISPLAY_NAME_MAX_LENGTH)).success).toBe(true);
    expect(displayNameSchema.safeParse("a".repeat(DISPLAY_NAME_MAX_LENGTH + 1)).success).toBe(
      false,
    );
  });
});

describe("avatarUrlSchema", () => {
  it("accepts http and https URLs", () => {
    expect(avatarUrlSchema.parse(" https://example.test/a.png ")).toBe(
      "https://example.test/a.png",
    );
    expect(avatarUrlSchema.safeParse("http://example.test/a.png").success).toBe(true);
  });

  it("rejects non-http(s) and relative values", () => {
    expect(avatarUrlSchema.safeParse("ftp://example.test/a.png").success).toBe(false);
    expect(avatarUrlSchema.safeParse("/avatars/a.png").success).toBe(false);
    expect(avatarUrlSchema.safeParse("not a url").success).toBe(false);
  });

  it("rejects a URL over the maximum length", () => {
    const longUrl = `https://example.test/${"a".repeat(AVATAR_URL_MAX_LENGTH)}`;
    expect(avatarUrlSchema.safeParse(longUrl).success).toBe(false);
  });
});

describe("profileCreateSchema", () => {
  it("accepts an empty object because both columns are nullable", () => {
    expect(profileCreateSchema.parse({})).toEqual({});
  });

  it("accepts either optional field on its own", () => {
    expect(profileCreateSchema.parse({ display_name: "Alice" })).toEqual({
      display_name: "Alice",
    });
    expect(profileCreateSchema.parse({ avatar_url: null })).toEqual({ avatar_url: null });
  });

  it("strips unknown keys instead of storing them", () => {
    expect(profileCreateSchema.parse({ display_name: "Alice", is_admin: true })).toEqual({
      display_name: "Alice",
    });
  });

  it("rejects an invalid optional field when present", () => {
    expect(profileCreateSchema.safeParse({ display_name: "" }).success).toBe(false);
    expect(profileCreateSchema.safeParse({ avatar_url: "javascript:alert(1)" }).success).toBe(
      false,
    );
  });
});

describe("profileUpdateSchema", () => {
  it("requires at least one known field", () => {
    expect(profileUpdateSchema.safeParse({}).success).toBe(false);
    expect(profileUpdateSchema.safeParse({ unknown: "value" }).success).toBe(false);
  });

  it("accepts a partial update", () => {
    expect(profileUpdateSchema.parse({ display_name: "Alice Updated" })).toEqual({
      display_name: "Alice Updated",
    });
    expect(profileUpdateSchema.parse({ avatar_url: null })).toEqual({ avatar_url: null });
  });

  it("rejects invalid supplied values", () => {
    expect(profileUpdateSchema.safeParse({ display_name: "   " }).success).toBe(false);
    expect(profileUpdateSchema.safeParse({ avatar_url: "ftp://example.test/a" }).success).toBe(
      false,
    );
  });
});
