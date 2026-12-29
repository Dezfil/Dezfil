import { coverTraversals } from "../auth/kept-traversals";

/** On an entry that a preview made: the map it is of. */
const MARK = "dezfilMapPreview";

type Win = Pick<Window, "history" | "location" | "addEventListener" | "removeEventListener">;

export interface PreviewHistory {
  open: () => void;
  close: () => void;
  stop: () => void;
}

/**
 * A preview's own entry in the browser's history. Opening one adds an entry
 * at the same address, marked, so that Back closes the preview and Forward
 * opens it again, and a page that is reloaded there comes back with it. The
 * step between the two entries stays on the map: it is taken here before the
 * private workspace ends the document for it, and before a page with unsaved
 * work asks. Any other step is leaving, and is left to them.
 */
export function previewHistory({ mapId, show, win = window }: {
  mapId: string;
  /** Told whether the preview is to be seen. */
  show: (open: boolean) => void;
  win?: Win;
}): PreviewHistory {
  const at = win.location.pathname;
  let open = false;
  /** The preview was closed on the page, and the step back is on its way. */
  let returning = false;

  const marked = () => (win.history.state as Record<string, unknown> | null)?.[MARK] === mapId;
  const here = () => win.location.pathname === at;
  const see = (next: boolean) => {
    if (open === next) return;
    open = next;
    show(next);
  };
  const push = () => {
    if (!marked()) win.history.pushState({ ...(win.history.state as object | null), [MARK]: mapId }, "");
  };

  const mine = () => here() && (returning || open || marked());
  const take = (event: Event) => {
    event.stopImmediatePropagation();
    if (!returning) { see(marked()); return; }
    returning = false;
    // Opened again before the step back had ended.
    if (open) push();
  };
  const letGo = coverTraversals(mine, take);
  // Where no private workspace hands the steps out.
  const pop = (event: Event) => { if (mine()) take(event); };
  win.addEventListener("popstate", pop, true);
  if (marked()) see(true);

  return {
    open: () => {
      if (open) return;
      if (here() && !returning) push();
      see(true);
    },
    close: () => {
      if (!open) return;
      see(false);
      // Where Back was pressed a moment before, the browser stands on the
      // map's own entry already, and one more step would leave the map.
      if (returning || !here() || !marked()) return;
      returning = true;
      win.history.back();
    },
    stop: () => {
      letGo();
      win.removeEventListener("popstate", pop, true);
    },
  };
}
