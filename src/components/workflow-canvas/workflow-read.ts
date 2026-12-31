import { readApiError, readOperations, readTables } from "../api";
import { acceptedDocumentFacts } from "../accepted-document-facts";
import { serverUnreachable } from "../failure-copy";
import { STALE_MESSAGE } from "../document-sequence";
import type { Part } from "../document-states/halt";
import { DocumentGone, type DocumentAnswer } from "../document-states/use-later-version";
import type { WorkflowListing } from "../workflow-model";
import type { LayoutRead } from "./placement";

export async function fetchWorkflow(id: string): Promise<WorkflowListing> {
  let response: Response;
  try {
    response = await fetch(`/api/recipes/${id}`, { cache: "no-store" });
  } catch {
    throw new Error(serverUnreachable("load the workflow"));
  }
  if (response.status === 404) throw new DocumentGone(await readApiError(response));
  if (!response.ok) throw new Error(await readApiError(response));
  return ((await response.json()) as { recipe: WorkflowListing }).recipe;
}

/** Who changed the workflow last, and when, and whether a step is still in it. */
export async function fetchWorkflowChange(id: string, part: Part | null = null): Promise<DocumentAnswer> {
  const recipe = await fetchWorkflow(id);
  const facts = acceptedDocumentFacts(recipe);
  return !part || recipe.steps.some((step) => step.id === part.id) ? facts : { ...facts, without: null };
}

export async function fetchLayout(id: string): Promise<LayoutRead> {
  let response: Response;
  try {
    response = await fetch(`/api/recipes/${id}/layout`, { cache: "no-store" });
  } catch {
    throw new Error(serverUnreachable("load the workflow's layout"));
  }
  if (!response.ok) throw new Error(await readApiError(response));
  return ((await response.json()) as { layout: LayoutRead }).layout;
}

export interface PageRead {
  recipe: WorkflowListing;
  layout: LayoutRead;
  tables: Awaited<ReturnType<typeof readTables>>;
  operations: Awaited<ReturnType<typeof readOperations>>;
}

export async function readWorkflowPage(id: string): Promise<PageRead> {
  const [recipe, layout, tables, operations] = await Promise.all([fetchWorkflow(id), fetchLayout(id), readTables(), readOperations()]);
  if (recipe.editRevision !== layout.editRevision) throw new Error(STALE_MESSAGE);
  return { recipe, layout, tables, operations };
}
