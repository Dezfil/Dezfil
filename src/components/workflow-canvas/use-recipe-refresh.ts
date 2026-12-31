import { useCallback, useRef, type Dispatch, type SetStateAction } from "react";
import { acceptedDocumentFacts } from "../accepted-document-facts";
import type { WorkflowListing, WorkflowStep } from "../workflow-model";
import { readKey } from "../workflow-producers";
import type { LayoutRead } from "./placement";
import { fetchLayout, fetchWorkflow, type PageRead } from "./workflow-read";
import type { WorkflowDocument } from "./workflow-document";

/** The page's arrangement with the saved places of steps that are new to it
 * and of the tables they read. What the page places itself stays, and so do
 * its notes: another client's moves are seen on the next load. */
function withPlacesOf(arrived: WorkflowStep[], layout: LayoutRead, saved: LayoutRead): LayoutRead {
  const placed = new Set(Object.keys(layout.sources).map(readKey));
  const wanted = new Set(arrived.flatMap((step) => step.reads.map(readKey)).filter((key) => !placed.has(key)));
  const steps = arrived.flatMap(({ id }) => (saved.steps[id] ? [[id, saved.steps[id]] as const] : []));
  const sources = Object.entries(saved.sources).filter(([name]) => wanted.has(readKey(name)));
  if (steps.length + sources.length === 0) return layout;
  return {
    ...layout,
    steps: { ...Object.fromEntries(steps), ...layout.steps },
    sources: { ...Object.fromEntries(sources), ...layout.sources },
    updatedAt: layout.updatedAt ?? saved.updatedAt,
  };
}

export function useRecipeRefresh(id: string, editorDocument: WorkflowDocument, setLive: Dispatch<SetStateAction<PageRead | null>>) {
  // Every accepted change re-reads the recipe; only the newest read lands,
  // so two edits' refreshes cannot put an older snapshot on screen last.
  const refreshSeq = useRef(0);
  const latestRecipeRead = useRef<Promise<boolean> | null>(null);
  const lastRead = useRef<WorkflowListing | null>(null);
  return useCallback(async (): Promise<boolean> => {
    const mine = ++refreshSeq.current;
    const accepted = acceptedDocumentFacts(editorDocument.recipe);
    setLive((l) => l ? { ...l, recipe: { ...l.recipe, ...accepted } } : l);
    const read = (async () => {
      try {
        const recipe = await fetchWorkflow(id);
        if (mine !== refreshSeq.current) return false;
        const known = new Set([editorDocument.recipe, lastRead.current].flatMap((r) => r?.steps.map((s) => s.id) ?? []));
        const arrived = recipe.steps.filter((step) => !known.has(step.id));
        // Without the places they were given, new steps land by the rule.
        const saved = arrived.length > 0 ? await fetchLayout(id).catch(() => null) : null;
        if (mine !== refreshSeq.current) return false;
        lastRead.current = recipe;
        // What a run did shows at once: it leaves the workflow's version
        // alone. A change by somebody else shows as well, while the page's
        // own edits and inverses keep the version they were made on.
        editorDocument.refresh(recipe);
        setLive((l) => (l ? { ...l, recipe, layout: saved ? withPlacesOf(arrived, l.layout, saved) : l.layout } : l));
        return true;
      } catch {
        // The next accepted change re-reads again; the canvas keeps what it has.
        return false;
      }
    })();
    latestRecipeRead.current = read;
    const landed = await read;
    // Superseded by a newer read: its landing is the answer.
    if (!landed && mine !== refreshSeq.current && latestRecipeRead.current) return latestRecipeRead.current;
    return landed;
  }, [id, editorDocument, setLive]);
}
