import type { PostgrestError, SupabaseClient } from "@supabase/supabase-js";

import {
  projectNameSchema,
  projectRowSchema,
  repositoryRowSchema,
  type Project,
  type Repository,
} from "../schemas/project";
import { supabase } from "../supabaseClient";

/**
 * Project and repository access (Phase 3).
 *
 * Reads run on the browser client under RLS. Writes go only through the
 * audited project RPCs; repositories and installations are written solely
 * by the webhook function under the service role, never from the browser.
 */

export type ProjectErrorCode =
  | "not_authenticated"
  | "invalid_input"
  | "query_failed"
  | "invalid_data";

export class ProjectQueryError extends Error {
  readonly code: ProjectErrorCode;
  constructor(code: ProjectErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "ProjectQueryError";
    this.code = code;
  }
}

const PROJECT_COLUMNS = "id, org_id, name, slug, archived_at, created_by, created_at";
const REPOSITORY_COLUMNS =
  "id, project_id, github_repo_id, github_owner_id, full_name, default_branch, private, archived, installation_id";

function toError(error: PostgrestError, action: string): ProjectQueryError {
  const message =
    error.code === "42501"
      ? "You do not have permission to perform that action in this organisation."
      : error.code === "23514"
        ? "That project change is not valid."
        : error.code === "P0002"
          ? "That project was not found."
          : `Unable to ${action} projects.`;
  return new ProjectQueryError("query_failed", message, { cause: error });
}

function invalidData(cause?: unknown): ProjectQueryError {
  return new ProjectQueryError(
    "invalid_data",
    "The project data returned by the server was not in the expected shape.",
    { cause },
  );
}

async function requireUser(client: SupabaseClient): Promise<void> {
  const { data, error } = await client.auth.getUser();
  if (error || !data.user) {
    throw new ProjectQueryError(
      "not_authenticated",
      "Your session could not be verified. Sign in again.",
      { cause: error ?? undefined },
    );
  }
}

export async function listProjects(
  orgId: string,
  client: SupabaseClient = supabase,
): Promise<Project[]> {
  await requireUser(client);
  const { data, error } = await client
    .from("projects")
    .select(PROJECT_COLUMNS)
    .eq("org_id", orgId)
    .order("created_at", { ascending: true });
  if (error) throw toError(error, "load");
  const projects: Project[] = [];
  for (const row of data ?? []) {
    const parsed = projectRowSchema.safeParse(row);
    if (!parsed.success) throw invalidData(parsed.error);
    projects.push(parsed.data);
  }
  return projects;
}

export async function listRepositories(
  projectIds: readonly string[],
  client: SupabaseClient = supabase,
): Promise<Repository[]> {
  await requireUser(client);
  if (projectIds.length === 0) return [];
  const { data, error } = await client
    .from("repositories")
    .select(REPOSITORY_COLUMNS)
    .in("project_id", [...projectIds])
    .order("full_name", { ascending: true });
  if (error) throw toError(error, "load");
  const repositories: Repository[] = [];
  for (const row of data ?? []) {
    const parsed = repositoryRowSchema.safeParse(row);
    if (!parsed.success) throw invalidData(parsed.error);
    repositories.push(parsed.data);
  }
  return repositories;
}

export async function createProject(
  orgId: string,
  name: string,
  client: SupabaseClient = supabase,
): Promise<string> {
  await requireUser(client);
  const parsedName = projectNameSchema.safeParse(name);
  if (!parsedName.success) {
    throw new ProjectQueryError(
      "invalid_input",
      parsedName.error.issues[0]?.message ?? "A project name is required.",
      { cause: parsedName.error },
    );
  }
  const { data, error } = await client.rpc("create_project", {
    p_org: orgId,
    p_name: parsedName.data,
  });
  if (error) throw toError(error, "create");
  if (typeof data !== "string") throw invalidData();
  return data;
}

export async function archiveProject(
  projectId: string,
  client: SupabaseClient = supabase,
): Promise<boolean> {
  await requireUser(client);
  const { data, error } = await client.rpc("archive_project", {
    p_project: projectId,
  });
  if (error) throw toError(error, "archive");
  if (typeof data !== "boolean") throw invalidData();
  return data;
}

/** Starts the GitHub App install flow; returns the GitHub URL to open. */
export async function startGithubInstall(
  orgId: string,
  client: SupabaseClient = supabase,
): Promise<string> {
  await requireUser(client);
  const { data, error } = await client.functions.invoke("github-install", {
    body: { org_id: orgId },
  });
  if (error) {
    throw new ProjectQueryError(
      "query_failed",
      "The GitHub install flow could not be started. Only organisation admins can connect GitHub.",
      { cause: error },
    );
  }
  const url = (data as { url?: unknown } | null)?.url;
  if (typeof url !== "string" || !url.startsWith("https://github.com/")) {
    throw invalidData(error);
  }
  return url;
}
