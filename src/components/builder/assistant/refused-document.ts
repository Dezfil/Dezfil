import type { AssistantEvent } from "@/lib/assistant/loop";
import type { DocumentEditorPort } from "../../document-editor-context";

const DOCUMENTS = new Set(["maps", "recipes"]);

/**
 * Whether the assistant was refused a change of the document that is open
 * here, for a newer version of it. The page then stops, as at a refused save
 * of its own. An answer about anything else, such as a workflow it was to run
 * beside an open map, says nothing about this document; and where it does not
 * tell, the document is read again at the end of the turn all the same.
 */
export function refusedHere(event: AssistantEvent, editor: Pick<DocumentEditorPort, "sequence" | "heldLayer">): boolean {
  if (event.type !== "tool_result" || (event.body as { error?: { code?: string } } | null)?.error?.code !== "stale_revision") return false;
  return (event.effects?.writes ?? []).some(({ resource, ids }) =>
    DOCUMENTS.has(resource) ? ids.includes(editor.sequence.documentId ?? "") : resource === "layers" && ids.some((id) => !!editor.heldLayer?.(id)));
}
