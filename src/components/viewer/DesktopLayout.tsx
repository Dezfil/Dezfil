"use client";

import { useState } from "react";
import { LegendPanel } from "../map/LegendPanel";
import { useLegendPlacement } from "../map/use-legend-placement";
import { useLiftClearance } from "../map/use-lift-clearance";
import { WidgetRail } from "../widgets/WidgetRail";
import { PREPARING, type ViewerParts } from "./viewer-parts";
import styles from "./PublishedView.module.css";

/**
 * A published page with room to spare: every part in a corner of its own,
 * the widget cards at the right, the time strip at the foot, and the legend
 * where its author put it.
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
  // Bottom corner stacks lift above the docked timeline only when their
  // horizontal extents would actually collide.
  const [timelineDockEl, setTimelineDockEl] = useState<HTMLElement | null>(
    null,
  );
  const [cornerBLEl, setCornerBLEl] = useState<HTMLElement | null>(null);
  const [cornerBREl, setCornerBREl] = useState<HTMLElement | null>(null);
  const [legendCandidateEl, setLegendCandidateEl] =
    useState<HTMLElement | null>(null);
  const [widgetStackEl, setWidgetStackEl] = useState<HTMLElement | null>(null);
  const liftBL = useLiftClearance(timelineDockEl, cornerBLEl);
  const liftBR = useLiftClearance(timelineDockEl, cornerBREl);
  const legendPlacement = useLegendPlacement(
    legendCorner,
    rail !== null,
    widgetStackEl,
    legendCandidateEl,
    `${liftBR}:${timelineDockEl !== null}`,
  );
  const legendDocked = legendPlacement.docked;

  // The legend joins its corner's overlay stack. Top-right docks when
  // widgets are visible; bottom-right remains standalone when its live
  // candidate fits below the widgets-only rail extent.
  const legendBox = (
    <div className={styles.legend}>
      <LegendPanel layers={legendLayers} />
    </div>
  );
  const dockedLegendBox = (
    <div className={styles.legend}>
      <LegendPanel
        layers={legendLayers}
        docked={legendPlacement.width === "rail"}
      />
    </div>
  );
  const bottomRightProbe = legendCorner === "bottom-right" && legendDocked;
  const bottomRightLegendBox = (
    <div
      className={styles.legend}
      ref={setLegendCandidateEl}
      data-legend-placement-probe={bottomRightProbe || undefined}
      aria-hidden={bottomRightProbe || undefined}
      inert={bottomRightProbe || undefined}
      style={bottomRightProbe ? { visibility: "hidden" } : undefined}
    >
      <LegendPanel layers={legendLayers} />
    </div>
  );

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
      {rail && (
        <WidgetRail {...rail} widgetsOnlyRef={setWidgetStackEl}>
          {legendDocked && dockedLegendBox}
        </WidgetRail>
      )}
      {notices}

      {timeline && (
        <div className={styles.timelineDock} ref={setTimelineDockEl}>
          {timeline}
        </div>
      )}

      <div className={`${styles.corner} ${styles.cornerTopLeft}`}>
        {card ? (
          <div className={styles.titleRow} data-beside-rail={rail !== null || undefined}>
            {titleBar}
            {card}
          </div>
        ) : titleBar}
        {troubles}
        {/* The control stack sits under the map's name, which reads as
            its heading, and above a top-left legend — the column stacks
            in DOM order, so there is no overlap and no CSS special case.
            It must stay a direct child: the corner grants pointer events
            to those only. */}
        {controls}
        {legendCorner === "top-left" && legendBox}
      </div>

      {!legendDocked && legendCorner === "top-right" && (
        <div className={`${styles.corner} ${styles.cornerTopRight}`}>
          {legendBox}
        </div>
      )}

      <div
        className={`${styles.corner} ${styles.cornerBottomLeft}`}
        ref={setCornerBLEl}
        data-lift={liftBL ? "" : undefined}
      >
        {legendCorner === "bottom-left" && legendBox}
      </div>

      <div
        className={`${styles.corner} ${styles.cornerBottomRight}`}
        ref={setCornerBREl}
        data-lift={liftBR ? "" : undefined}
      >
        {legendCorner === "bottom-right" && bottomRightLegendBox}
        {credit}
      </div>
    </>
  );
}
