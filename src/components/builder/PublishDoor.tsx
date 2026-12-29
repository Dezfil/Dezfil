"use client";

import type { MapWithLayers } from "@/lib/metadata/maps";
import { PublishControl } from "./publish/PublishControl";
import styles from "./PublishDoor.module.css";

/**
 * Publish where the builder shows it, in the header and on a phone. While the
 * map has no layer, the next step is to add one: Publish still works, and its
 * button is plain, so that the green one is Add layer.
 */
export function PublishDoor({ map, onChange }: { map: MapWithLayers; onChange: () => void }) {
  return (
    <span className={styles.door} data-no-layers={map.layers.length === 0 || undefined}>
      <PublishControl map={map} onChange={onChange} />
    </span>
  );
}
