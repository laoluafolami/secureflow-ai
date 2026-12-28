import { ProjectsPanel } from "../../projects/ProjectsPanel";
import { PageHeader } from "../components/primitives";

/** Connected code: projects, linked repositories and the GitHub App connection. */
export function RepositoriesPage() {
  return (
    <>
      <PageHeader
        eyebrow="Repositories"
        title="Connected code"
        description="Projects group the repositories you scan. Connect the SecureFlow GitHub App to import repositories into a project, then run the action in their workflows."
      />
      <ProjectsPanel />
    </>
  );
}
