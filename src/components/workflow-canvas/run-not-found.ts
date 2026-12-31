import { DocumentGone } from "../document-states/use-later-version";
import type { WorkflowDocument } from "./workflow-document";
import { fetchWorkflow } from "./workflow-read";

/** After a run that was refused because something was not found. That can be
 * the workflow, the step the run starts from, or a dataset that a step reads,
 * and only for the first two does the page take nothing more. So the workflow
 * is asked. Belongs in a turn of the document: none of the page's own changes
 * is on its way then, and a newer version is somebody else's. Without an
 * answer the page stays as it is. */
export async function haltWhereGone(document: WorkflowDocument, stepId?: string): Promise<void> {
  if (document.stale) return;
  try {
    const { editRevision } = await fetchWorkflow(document.id);
    if (document.revision && editRevision !== document.revision) document.halt({ kind: "changed", part: stepId ? { kind: "step", id: stepId } : null }, "run");
  } catch (cause) {
    if (cause instanceof DocumentGone) document.halt({ kind: "gone" }, "run");
  }
}
