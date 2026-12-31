import type { CSSProperties } from "react";
import type { MissingImagery } from "./missing-imagery";
import { useStageRoom } from "./use-stage-room";
import styles from "./MapCanvas.module.css";

/**
 * The basemap-failure chip (extracted from MapCanvas): shown while
 * tiles cannot load, anchored inside the visible window at top center —
 * the corners belong to the hosts' own chrome. The wrap spans the whole
 * viewport in the builder, so the builder's padding recenters the chip
 * on the visible map, and it stands under what is there already. Satellite
 * images that are missing under a basemap that did load have their own words,
 * and a picture of the map has none.
 * The region around it is always there: a screen reader says what comes into
 * one it knows, and may miss one that comes with its words.
 */
export function BasemapOfflineNotice({
  failed,
  customBasemap,
  imagery = null,
  padding,
}: {
  /** The basemap itself did not load. */
  failed: boolean;
  customBasemap: boolean;
  imagery?: MissingImagery;
  padding?: { top: number; right: number; bottom: number; left: number };
}) {
  const room = useStageRoom();
  return (
    <div role="status">
      {(failed || imagery) && (
        <div
          className={styles.offline}
          ref={room.hold("basemap")}
          data-missing-imagery={failed ? undefined : (imagery ?? undefined)}
          style={
            padding
              ? {
                  "--notice-top": `${padding.top + 12}px`,
                  "--notice-middle": `calc(50% + ${(padding.left - padding.right) / 2}px)`,
                } as CSSProperties
              : undefined
          }
        >
          {!failed
            ? imagery === "all" ? "Satellite images could not be loaded" : "Some satellite images could not be loaded"
            : customBasemap
            ? "This map’s basemap did not load · showing the data only"
            : "The basemap did not load · showing the data only"}
        </div>
      )}
    </div>
  );
}
