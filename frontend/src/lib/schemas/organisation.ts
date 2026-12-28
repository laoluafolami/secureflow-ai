import { z } from "zod";

/**
 * Zod schemas for `public.organisations` and `public.organisation_members`
 * (Phase 2 tenancy migrations). The database remains the security boundary:
 * RLS plus the SECURITY DEFINER RPCs decide access. These schemas are the
 * application data boundary — they validate what the app sends and what
 * PostgREST returns, and they are the single source of the TS types.
 */

export const ORGANISATION_NAME_MAX_LENGTH = 120;

export const organisationIdSchema = z.uuid();
export const userIdSchema = z.uuid();

/** The five Phase 2 roles, ranked viewer < developer < security_manager < admin < owner. */
export const organisationRoleSchema = z.enum([
  "viewer",
  "developer",
  "security_manager",
  "admin",
  "owner",
]);

export const organisationMemberStatusSchema = z.enum([
  "invited",
  "active",
  "suspended",
  "removed",
]);

/** Roles an admin may grant directly; `owner` moves only via transfer. */
export const assignableRoleSchema = z.enum([
  "viewer",
  "developer",
  "security_manager",
  "admin",
]);

/** Statuses an admin may set; `invited` is a system state, not a choice here. */
export const assignableStatusSchema = z.enum(["active", "suspended", "removed"]);

export const rankOf = (role: OrganisationRole): number =>
  ({ viewer: 1, developer: 2, security_manager: 3, admin: 4, owner: 5 })[role];

/** A `public.organisations` row (RLS hides soft-deleted rows from clients). */
export const organisationRowSchema = z.object({
  id: organisationIdSchema,
  name: z.string().min(1),
  slug: z.string().min(1),
  is_personal: z.boolean(),
  created_by: userIdSchema.nullable(),
});

/** A `public.organisation_members` row. */
export const organisationMemberRowSchema = z.object({
  org_id: organisationIdSchema,
  user_id: userIdSchema,
  role: organisationRoleSchema,
  status: organisationMemberStatusSchema,
});

/** Membership joined with its organisation, as the workspace switcher needs. */
export const myMembershipRowSchema = organisationMemberRowSchema.extend({
  organisation: organisationRowSchema,
});

export const organisationNameSchema = z
  .string()
  .trim()
  .min(1, "Organisation name cannot be blank.")
  .max(
    ORGANISATION_NAME_MAX_LENGTH,
    `Organisation name must be ${ORGANISATION_NAME_MAX_LENGTH} characters or fewer.`,
  );

/** Input for creating a shared organisation. */
export const organisationCreateSchema = z.object({
  name: organisationNameSchema,
});

/** Response from the org-membership Edge Function. */
export const organisationInviteResultSchema = z.object({
  status: z.enum(["invited", "added"]),
  user_id: userIdSchema,
  email: z.string().email(),
  role: assignableRoleSchema,
  invitation_sent: z.boolean(),
});

export const organisationInviteInputSchema = z.object({
  email: z.string().trim().email("Enter a valid email address.").max(254),
  role: assignableRoleSchema,
});

export const organisationRoleChangeSchema = z.object({
  role: assignableRoleSchema,
});

export const organisationStatusChangeSchema = z.object({
  status: assignableStatusSchema,
});

export type Organisation = z.infer<typeof organisationRowSchema>;
export type OrganisationMember = z.infer<typeof organisationMemberRowSchema>;
export type MyMembership = z.infer<typeof myMembershipRowSchema>;
export type OrganisationRole = z.infer<typeof organisationRoleSchema>;
export type OrganisationMemberStatus = z.infer<
  typeof organisationMemberStatusSchema
>;
export type AssignableRole = z.infer<typeof assignableRoleSchema>;
export type AssignableStatus = z.infer<typeof assignableStatusSchema>;
export type OrganisationCreateInput = z.infer<typeof organisationCreateSchema>;
export type OrganisationInviteInput = z.infer<typeof organisationInviteInputSchema>;
export type OrganisationInviteResult = z.infer<
  typeof organisationInviteResultSchema
>;
