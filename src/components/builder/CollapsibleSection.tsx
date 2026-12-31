"use client";

import { createContext, useContext, useReducer, type ReactNode } from "react";
import { ReadingButton } from "../document-states/waiting";
import { ChevronIcon } from "../ui/icons";
import { useCutWords } from "../ui/use-cut-words";
import panel from "./panel.module.css";
import { onPrivateReset } from "../auth/private-state";
import type { Tally } from "./style-panel/section-words";
import { useSectionMark } from "./unsaved/marks";

/** What a person opened or closed, per layer, and only that: where a section
 * starts is asked for each time, so a change of it moves nothing they touched.
 * Module scope so the choice
 * survives the panel unmounting when a layer is deselected, and dies with
 * the page: a reload starts afresh. */
const chosenByLayer = new Map<string, Map<string, boolean>>();
onPrivateReset(() => chosenByLayer.clear());

/** In a short panel, the names of the sections that start open; every other
 * one starts closed and says what is set. Null in the full panel, where all
 * start open. */
const ShortPanel = createContext<ReadonlySet<string> | null>(null);
export const ShortPanelProvider = ShortPanel.Provider;

/**
 * One foldable section of the layer panel: the shared uppercase header
 * becomes the toggle and a chevron shows the state.
 */
export function CollapsibleSection({
  layerId,
  name,
  label,
  tally = null,
  set,
  owns,
  children,
}: {
  layerId: string;
  /** Stable key for the session memory, e.g. "fill". */
  name: string;
  label: ReactNode;
  /** How many things are inside, beside the name while it is closed. */
  tally?: Tally | null;
  /** What is set, at the closed section's right in a short panel. */
  set?: string;
  /** The settings found here, by the paths they are stored under. */
  owns?: readonly string[];
  children: ReactNode;
}) {
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  const openAtFirst = useContext(ShortPanel);
  const open = chosenByLayer.get(layerId)?.get(name) ?? (openAtFirst === null || openAtFirst.has(name));
  const said = openAtFirst !== null && !open ? set : undefined;
  const [words, cut] = useCutWords([said]);
  const { mark, inside } = useSectionMark(layerId, owns);
  const toggle = () => {
    let chosen = chosenByLayer.get(layerId);
    if (!chosen) chosenByLayer.set(layerId, (chosen = new Map()));
    chosen.set(name, !open);
    rerender();
  };
  return (
    <section className={panel.section}>
      <ReadingButton
        className={panel.sectionHead}
        aria-expanded={open}
        data-hint={said && cut ? said : undefined}
        data-hint-always={said && cut ? "" : undefined}
        onClick={toggle}
      >
        <span className={panel.sectionLabel}>
          {label}
          {!open && tally && (
            <>
              <span aria-hidden="true"> · {tally.shown}</span>
              <span className={panel.said}>, {tally.said}</span>
            </>
          )}
          {mark}
        </span>
        {said && (
          <span className={panel.sectionSet} ref={words}>
            <span className={panel.said}>, </span>{said}
          </span>
        )}
        <span className={panel.sectionChevron} data-open={open}>
          <ChevronIcon />
        </span>
      </ReadingButton>
      {open && inside(children)}
    </section>
  );
}
