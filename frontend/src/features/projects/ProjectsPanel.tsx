import { useCallback, useEffect, useState } from "react";

import { Alert } from "../../components/Alert";
import { useOrganisation } from "../organisations/OrganisationProvider";
import {
  archiveProject,
  createProject,
  startGithubInstall,
  listProjects,
  listRepositories,
} from "../../lib/queries/projects";
import { rankOf } from "../../lib/schemas/organisation";
import type { Project, Repository } from "../../lib/schemas/project";

/**
 * Real projects and linked repositories for the current organisation
 * (Phase 3). Reads run under RLS; create/archive call the audited RPCs.
 * Repositories appear here only after the GitHub App webhook links them —
 * the panel never invents connections.
 */
export function ProjectsPanel() {
  const { currentOrgId, currentOrganisation, currentMembership } =
    useOrganisation();
  const [projects, setProjects] = useState<Project[]>([]);
  const [repositories, setRepositories] = useState<Repository[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);

  const callerRank = currentMembership ? rankOf(currentMembership.role) : 0;
  const isAdmin =
    callerRank >= rankOf("admin") && currentMembership?.status === "active";

  const load = useCallback(async () => {
    if (!currentOrgId) return;
    setLoading(true);
    setError(null);
    try {
      const loaded = await listProjects(currentOrgId);
      setProjects(loaded);
      setRepositories(
        await listRepositories(loaded.map((project) => project.id)),
      );
    } catch (loadError) {
      setError(
        loadError instanceof Error
          ? loadError.message
          : "Projects could not be loaded. Try again.",
      );
    } finally {
      setLoading(false);
    }
  }, [currentOrgId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!currentOrgId || !currentOrganisation) {
    return <p className="settings-copy">No active organisation selected.</p>;
  }
  const orgId: string = currentOrgId;

  const reposByProject = new Map<string, Repository[]>();
  for (const repo of repositories) {
    const list = reposByProject.get(repo.project_id) ?? [];
    list.push(repo);
    reposByProject.set(repo.project_id, list);
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusyId("create");
    setError(null);
    try {
      await createProject(orgId, name);
      setName("");
      await load();
    } catch (createError) {
      setError(
        createError instanceof Error
          ? createError.message
          : "The project could not be created. Try again.",
      );
    } finally {
      setBusyId(null);
    }
  }

  async function connectGithub() {
    setBusyId("install");
    setError(null);
    try {
      const url = await startGithubInstall(orgId);
      window.location.assign(url);
    } catch (installError) {
      setError(
        installError instanceof Error
          ? installError.message
          : "The GitHub install flow could not be started. Try again.",
      );
      setBusyId(null);
    }
  }

  async function archive(projectId: string) {
    setBusyId(projectId);
    setError(null);
    try {
      await archiveProject(projectId);
      await load();
    } catch (archiveError) {
      setError(
        archiveError instanceof Error
          ? archiveError.message
          : "The project could not be archived. Try again.",
      );
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section className="panel" aria-labelledby="projects-panel-title">
      <h2 id="projects-panel-title">Projects in {currentOrganisation.name}</h2>
      <p className="settings-copy">
        Projects group repositories for scanning. Creating or archiving a
        project needs an organisation admin or owner role and is audited.
      </p>
      {error ? <Alert>{error}</Alert> : null}
      {loading ? (
        <p className="settings-copy">Loading projects…</p>
      ) : projects.length === 0 ? (
        <p className="settings-copy">No projects yet in this organisation.</p>
      ) : (
        <ul className="team-list">
          {projects.map((project) => (
            <li key={project.id} className="team-member">
              <span className="team-member__id">
                <strong>{project.name}</strong> · {project.slug}
                {project.archived_at ? " · archived" : ""}
                {" · repositories: "}
                {(reposByProject.get(project.id) ?? [])
                  .map((repo) => repo.full_name)
                  .join(", ") || "none linked yet"}
              </span>
              {isAdmin && !project.archived_at ? (
                <span className="team-member__actions">
                  <button
                    type="button"
                    disabled={busyId === project.id}
                    onClick={() => void archive(project.id)}
                  >
                    Archive
                  </button>
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {isAdmin ? (
        <p>
          <button
            type="button"
            disabled={busyId === "install"}
            onClick={() => void connectGithub()}
          >
            Connect GitHub…
          </button>
        </p>
      ) : null}
      {isAdmin ? (
        <form onSubmit={(event) => void submit(event)}>
          <label>
            New project name{" "}
            <input
              aria-label="New project name"
              value={name}
              maxLength={120}
              onChange={(event) => setName(event.target.value)}
            />
          </label>{" "}
          <button type="submit" disabled={busyId === "create" || name.trim() === ""}>
            Create project
          </button>
        </form>
      ) : (
        <p className="settings-copy">
          Only organisation admins and owners can create projects.
        </p>
      )}
    </section>
  );
}
