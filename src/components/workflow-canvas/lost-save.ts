import { deriveTableName } from "@/lib/ingest/naming";
import { readStored } from "../save-again";
import type { WorkflowListing, WorkflowStep } from "../workflow-model";
import { layoutContents, recipeContents, stable } from "./addition-recovery";
import type { LayoutRead } from "./placement";
import type { WorkflowDocument } from "./workflow-document";

/**
 * Whether a save whose answer never came is stored after all: the workflow
 * as the server holds it differs from the one the save was made on by that
 * save, and by nothing else. A change beside it is somebody else's, so
 * nothing is found, and the save meets the server's own refusal instead of
 * taking their work for its own.
 */

export interface Held { recipe: WorkflowListing; layout: LayoutRead }

async function changed(document: WorkflowDocument): Promise<{ before: Held; now: Held } | null> {
  const { id, recipe, layout, revision } = document;
  const [now, positions] = await Promise.all([
    readStored<{ recipe: WorkflowListing }>(`/api/recipes/${id}`),
    readStored<{ layout: LayoutRead }>(`/api/recipes/${id}/layout`),
  ]);
  if (!recipe || !layout || !now || !positions || document.revision !== revision) return null;
  if (now.recipe.editRevision === revision || now.recipe.editRevision !== positions.layout.editRevision) return null;
  return { before: { recipe, layout }, now: { recipe: now.recipe, layout: positions.layout } };
}
const sameRecipe = (a: WorkflowListing, b: WorkflowListing) => stable(recipeContents(a)) === stable(recipeContents(b));
const sameLayout = (a: LayoutRead, b: LayoutRead, recipe: WorkflowListing) => stable(layoutContents(a, recipe)) === stable(layoutContents(b, recipe));

export async function storedLayout(document: WorkflowDocument, sent: Pick<LayoutRead, "steps" | "sources" | "notes">): Promise<Held | null> {
  const found = await changed(document);
  return found && sameRecipe(found.before.recipe, found.now.recipe) &&
    sameLayout({ ...found.before.layout, ...sent }, found.now.layout, found.now.recipe) ? found.now : null;
}

export async function storedName(document: WorkflowDocument, name: string): Promise<Held | null> {
  const found = await changed(document);
  return found && sameRecipe({ ...found.before.recipe, name }, found.now.recipe) &&
    sameLayout(found.before.layout, found.now.layout, found.now.recipe) ? found.now : null;
}

/** An output's name is stored as the name its dataset will have. */
const stored = ({ name, ...parameters }: Record<string, unknown>) => ({ ...parameters, name: typeof name === "string" && name.trim() ? deriveTableName(name.trim(), new Set()) : name });

export async function storedEdit(document: WorkflowDocument, stepId: string, parameters: Record<string, unknown>): Promise<Held & { step: WorkflowStep; applied: "active" | "proposed" } | null> {
  const found = await changed(document);
  const step = found?.now.recipe.steps.find((candidate) => candidate.id === stepId);
  if (!found || !step || stable(stored(step.proposedParameters ?? step.parameters)) !== stable(stored(parameters))) return null;
  // An edit can move its node and the nodes that read it; the order is
  // compared by nobody.
  const others = (recipe: WorkflowListing) => ({ ...recipe, steps: recipe.steps.filter((candidate) => candidate.id !== stepId)
    .map((candidate) => ({ ...candidate, ordinal: 0 })).sort((a, b) => a.id.localeCompare(b.id)) });
  if (!sameRecipe(others(found.before.recipe), others(found.now.recipe)) ||
    !sameLayout(found.before.layout, found.now.layout, found.now.recipe)) return null;
  return { ...found.now, step, applied: step.proposedParameters ? "proposed" : "active" };
}
