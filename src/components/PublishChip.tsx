"use client";

import type { ReactNode } from "react";
import { usePublishedPause } from "./published-pause";
import { PauseIcon } from "./ui/icons";
import gallery from "./gallery.module.css";

/** The chip of something published: green while its link opens, amber with
 * two bars while published maps are paused. */
export function PublishedChip({ live = "Published", paused = "Paused" }: { live?: ReactNode; paused?: ReactNode }) {
  return usePublishedPause()
    ? <span className={gallery.chip} data-paused><PauseIcon />{paused}</span>
    : <span className={gallery.chip} data-live><i />{live}</span>;
}

/** A map's state on its card and its row. */
export function PublishChip({ published }: { published: boolean }) {
  return published ? <PublishedChip /> : <span className={gallery.chip}><i />Draft</span>;
}
