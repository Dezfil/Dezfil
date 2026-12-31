import { readApiFailure } from "../api";
import { noLongerAvailable } from "../document-states/no-longer-available";

/** Why nothing was filed. `gone` says what is not there any more where that
 * is the reason: the project, or something that was to go into it. */
export interface RefusedFiling { message: string; gone: "project" | "item" | null }

/** The refusal names neither, so the project is asked whether it is there. */
export async function refusedFiling(response: Response, projectId: string): Promise<RefusedFiling> {
  const { code, message } = await readApiFailure(response);
  if (response.status !== 404 || code !== "not_found") return { message, gone: null };
  const project = await fetch(`/api/projects/${projectId}`, { cache: "no-store" }).catch(() => null);
  if (project?.status === 404) return { message: `${noLongerAvailable("project")}. Nothing was added.`, gone: "project" };
  return project?.ok ? { message: "Something you wanted to add is no longer available. Nothing was added.", gone: "item" } : { message, gone: null };
}
