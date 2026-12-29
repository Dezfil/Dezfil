"use client";

import { useReducer, type ReactNode } from "react";
import { ChevronIcon } from "../ui/icons";
import panel from "./panel.module.css";
import { onPrivateReset } from "../auth/private-state";
import { useSectionMark } from "./unsaved/marks";

/** Collapsed sections per layer — module scope so the choice
 * survives the panel unmounting when a layer is deselected, and dies with
 * the page: a reload starts all-expanded again. */
const collapsedByLayer = new Map<string, Set<string>>();
onPrivateReset(() => collapsedByLayer.clear());

/**
 * One foldable section of the layer panel: the shared uppercase header
 * becomes the toggle, a chevron shows the state, and everything starts
 * expanded.
 */
export function CollapsibleSection({
  layerId,
  name,
  label,
  owns,
  children,
}: {
  layerId: string;
  /** Stable key for the session memory, e.g. "fill". */
  name: string;
  label: ReactNode;
  /** The settings found here, by the paths they are stored under. */
  owns?: readonly string[];
  children: ReactNode;
}) {
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  const open = !collapsedByLayer.get(layerId)?.has(name);
  const { mark, inside } = useSectionMark(layerId, owns);
  const toggle = () => {
    let set = collapsedByLayer.get(layerId);
    if (!set) collapsedByLayer.set(layerId, (set = new Set()));
    if (open) set.add(name);
    else set.delete(name);
    rerender();
  };
  return (
    <section className={panel.section}>
      <button
        type="button"
        className={panel.sectionHead}
        aria-expanded={open}
        onClick={toggle}
      >
        <span className={panel.sectionLabel}>{label}{mark}</span>
        <span className={panel.sectionChevron} data-open={open}>
          <ChevronIcon />
        </span>
      </button>
      {open && inside(children)}
    </section>
  );
}
