import { z } from "zod";

/**
 * Zod schemas for Phase 3 tables (`projects`, `repositories`,
 * `github_installations`). The database remains the security boundary;
 * these validate app input and PostgREST output.
 */

export const PROJECT_NAME_MAX_LENGTH = 120;

export const projectIdSchema = z.uuid();
export const orgIdSchema = z.uuid();

export const projectRowSchema = z.object({
  id: projectIdSchema,
  org_id: orgIdSchema,
  name: z.string().min(1).max(PROJECT_NAME_MAX_LENGTH),
  slug: z.string().min(1),
  archived_at: z.string().nullable(),
  created_by: z.uuid().nullable(),
  created_at: z.string(),
});

export const repositoryRowSchema = z.object({
  id: z.uuid(),
  project_id: projectIdSchema,
  github_repo_id: z.number().int(),
  github_owner_id: z.number().int().nullable(),
  full_name: z.string().min(1),
  default_branch: z.string().nullable(),
  private: z.boolean(),
  archived: z.boolean(),
  installation_id: z.uuid().nullable(),
});

export const githubInstallationRowSchema = z.object({
  id: z.uuid(),
  installation_id: z.number().int(),
  account_login: z.string().min(1),
  account_id: z.number().int(),
  account_type: z.enum(["User", "Organization"]),
  org_id: orgIdSchema,
  suspended_at: z.string().nullable(),
  permissions: z.record(z.string(), z.unknown()),
});

export const projectNameSchema = z
  .string()
  .trim()
  .min(1, "A project name is required.")
  .max(PROJECT_NAME_MAX_LENGTH, "Project names are at most 120 characters.");

export type Project = z.infer<typeof projectRowSchema>;
export type Repository = z.infer<typeof repositoryRowSchema>;
export type GithubInstallation = z.infer<typeof githubInstallationRowSchema>;
