"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { BasemapStyle } from "@/lib/basemap";
import { atStart } from "@/lib/map-opening";
import type { ViewerControls, Viewport } from "@/lib/metadata/maps";
import { handFocusBack } from "../ui/focus-for-now";
import { StateNews } from "../ui/StateCard";
import { READING } from "../viewer/map-read";
import { PublishedNotice } from "../viewer/PublishedNotice";
import { PublishedView, type ViewData } from "../viewer/PublishedView";
import { previewAddresses } from "../viewer/view-addresses";
import type { ViewTheme } from "../viewer/view-theme";
import { WithoutMap } from "../viewer/WithoutMap";
import { PreviewCard } from "./PreviewCard";
import { PreviewGuard } from "./PreviewGuard";
import { usePreviewPage } from "./preview-page";
import { PREVIEW_BROKEN, PREVIEW_GONE, previewWords } from "./preview-words";
import { coverBuilder } from "./under-preview";
import styles from "./MapPreview.module.css";

const missingIn = (view: ViewData | null) =>
  view && view.layers.filter((layer) => view.unavailableLayers?.includes(layer.id)).map((layer) => layer.name);

/**
 * The page a map's readers would get, over the builder it was opened from.
 * The builder stays mounted under it, out of reach of the pointer, the
 * keyboard and a screen reader, and stands as it was left once this goes.
 *
 * It stands beside the body, not in it: what the builder writes on the body
 * (a phone's form, a full map, the look's own inks) restyles every shared
 * part under it, and a reader's page has none of that. The outer element is
 * the root of a published page, Dezfil's own tones by day whatever look and
 * mode the workspace has; the inner one is the page.
 */
export function MapPreview({ mapId, name, typedName, choices, ready, unsaved, from, basemapUrl, basemaps, onBack }: {
  mapId: string;
  name: string;
  /** The name it would be published under, where that is typed and not stored. */
  typedName: string | null;
  /** What publishing a draft would store now: the mode it opens in, and what
   * its readers can do. A published map is shown with its own. */
  choices: { theme: ViewTheme; viewerControls: ViewerControls };
  /** No save is on its way: what is stored is what the builder shows. */
  ready: boolean;
  /** The builder holds changes that are not stored. */
  unsaved: boolean;
  /** What opened it, where the focus goes back to. */
  from: HTMLElement | null;
  basemapUrl: string | null;
  basemaps: BasemapStyle[];
  onBack: () => void;
}) {
  const [host] = useState(() => {
    const beside = document.createElement("div");
    beside.dataset.mapPreview = "";
    return beside;
  });
  const holdsFocusRef = useRef(true);
  useLayoutEffect(() => {
    const { body, documentElement } = document;
    const uncover = coverBuilder();
    documentElement.appendChild(host);
    body.setAttribute("inert", "");
    return () => {
      uncover();
      host.remove();
      body.removeAttribute("inert");
      handFocusBack(from);
    };
  }, [host, from]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // Decided once everybody has heard the press: a menu, a pop-up or an
      // open name of the page closes first, and says that it took it.
      setTimeout(() => { if (!event.defaultPrevented) onBack(); });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onBack]);

  // As they were when the preview was opened. A save that begins under it (an
  // assistant's, still at work) does not take the page away again.
  const [{ theme, viewerControls }] = useState(choices);
  const [asked, setAsked] = useState(ready);
  if (ready && !asked) setAsked(true);
  const addresses = useMemo(() => previewAddresses(mapId, theme, viewerControls), [mapId, theme, viewerControls]);
  const { start, operatorPage } = usePreviewPage();
  const framed = useCallback((opening: Viewport) => start !== null && atStart(opening, start), [start]);

  const [said, setSaid] = useState<string | null>(null);
  const card = (view: ViewData | null) => (
    <PreviewCard words={previewWords({ unsaved, missing: missingIn(view) })} holdsFocusRef={holdsFocusRef} onWords={view ? setSaid : undefined} onBack={onBack} />
  );
  return createPortal(
    <div className={styles.root} role="dialog" aria-modal="true" aria-label={`Preview of ${typedName ?? name}`} data-look-default="light">
      <StateNews of={said} words={said ?? ""} />
      <div data-published-view data-view-theme={theme}>
        <PreviewGuard fallback={(again) => (
          // The new page's way back takes the focus of the button that goes.
          <WithoutMap read={{ is: "failed" }} title={PREVIEW_BROKEN} card={card(null)} onAgain={() => { holdsFocusRef.current = true; again(); }} />
        )}>
          {asked ? (
            <PublishedView
              addresses={addresses}
              name={typedName}
              basemapUrl={basemapUrl}
              basemaps={basemaps}
              framed={framed}
              operatorPage={operatorPage}
              card={card}
              gone={<PublishedNotice {...PREVIEW_GONE} />}
            />
          ) : <WithoutMap read={READING} card={card(null)} />}
        </PreviewGuard>
      </div>
    </div>,
    host,
  );
}
