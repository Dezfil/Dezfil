"use client";

import { LegendPanel } from "../map/LegendPanel";
import { useStageGiven, useStageRoom } from "../map/use-stage-room";
import { WidgetRail } from "../widgets/WidgetRail";
import { PREPARING, type ViewerParts } from "./viewer-parts";
import styles from "./PublishedView.module.css";

const LEGEND_AT = {
  "top-left": styles.legendTopLeft,
  "top-right": styles.cornerTopRight,
  "bottom-left": styles.cornerBottomLeft,
  "bottom-right": styles.cornerBottomRight,
} as const;

/**
 * A published page with room to spare: every part in a corner of its own,
 * the widget cards at the right, the time strip at the foot, and the legend
 * where its author put it. In a low or narrow window or frame they give way to
 * each other as the builder's do (use-stage-room).
 */
export function DesktopLayout({
  name,
  card,
  preparing,
  troubles,
  controls,
  rail,
  notices,
  timeline,
  legendLayers,
  legendCorner,
  credit,
}: ViewerParts) {
  const room = useStageRoom();
  useStageGiven(room, { page: "published", corner: legendCorner, pill: false });

  const titleBar = (
    <header className={styles.titleBar}>
      <h1 className={styles.title}>{name}</h1>
      {preparing && (
        <span className={styles.preparing}>{PREPARING}</span>
      )}
    </header>
  );

  return (
    <>
      {/* The live dashboard: read-only reader, live values; the
          overflow menu offers Clear selection only. */}
      {rail && <WidgetRail {...rail} railRef={room.hold("cards")} />}
      {notices}

      {timeline && (
        <div className={styles.timelineDock} ref={room.hold("strip")}>
          {timeline}
        </div>
      )}

      {/* The control stack sits under the map's name, which reads as its
          heading, and under what the page says of its layers. */}
      <div className={`${styles.corner} ${styles.cornerTopLeft}`}>
        <div className={styles.heading} ref={room.hold("heading")}>
          {card ? (
            <div className={styles.titleRow}>
              {titleBar}
              {card}
            </div>
          ) : titleBar}
          {troubles}
        </div>
        <div ref={room.hold("buttons")}>{controls}</div>
      </div>

      <div
        // Another corner is another place: the box does not glide across the map.
        key={legendCorner}
        className={`${styles.corner} ${LEGEND_AT[legendCorner]}`}
        ref={room.hold("legend")}
      >
        <LegendPanel layers={legendLayers} />
      </div>

      <div className={`${styles.corner} ${styles.credit}`} ref={room.hold("credit")}>
        {credit}
      </div>
    </>
  );
}
