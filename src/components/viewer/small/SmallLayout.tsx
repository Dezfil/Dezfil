"use client";

import type { FitPadding } from "@/lib/fit-camera";
import { LegendPanel, legendItems } from "../../map/LegendPanel";
import { WidgetRail } from "../../widgets/WidgetRail";
import type { SmallShape } from "../small-screen";
import { PREPARING, type ViewerParts } from "../viewer-parts";
import { SmallCard } from "./SmallCard";
import { SmallName } from "./SmallName";
import { useCardPlan } from "./use-card-plan";
import styles from "./SmallLayout.module.css";

/**
 * A published page on a phone, in any frame as small, and in an embed that is
 * not wide: the name and the map's buttons at the top, and one card that holds
 * the time strip, the legend and the widget cards. The card stands at the foot,
 * or at the right of a frame that lies on its side, and never takes a touch
 * that starts on the map.
 */
export function SmallLayout({
  shape,
  onCovered,
  buttons,
  name,
  card,
  preparing,
  troubles,
  controls,
  rail,
  notices,
  timeline,
  legendLayers,
  credit,
}: ViewerParts & {
  shape: SmallShape;
  /** Told what the parts cover of the map as the page opens, for a fit. */
  onCovered: (covered: FitPadding | null) => void;
}) {
  const hasLegend = legendItems(legendLayers).length > 0;
  const hasList = hasLegend || rail !== null;
  const hasStrip = Boolean(timeline);
  const hasCard = hasStrip || hasList;
  const side = shape === "side";
  const { stops, first, over, meets, notes, nameRef, controlsRef, cardRef, stripRef, listRef, creditRef } = useCardPlan({
    shape,
    buttons,
    holds: `${hasStrip} ${hasList}`,
    onCovered,
  });

  return (
    <>
      <div className={styles.top} data-beside-card={(side && hasCard) || undefined}>
        {card ? (
          <div ref={(head) => { nameRef.current = head; }} className={styles.head}>
            <SmallName name={name} />
            {card}
          </div>
        ) : <SmallName ref={nameRef} name={name} />}
        <div className={styles.under} data-notes-under={notes !== null || undefined}>
          <div ref={controlsRef} className={styles.controls} data-viewer-controls data-meets-credit={meets || undefined}>
            {controls}
          </div>
          <div className={styles.notes} data-viewer-notes style={notes === null ? undefined : { maxHeight: notes }}>
            <div className={styles.lasting}>
              {preparing && <span className={styles.preparing}>{PREPARING}</span>}
              {troubles}
            </div>
            {notices}
          </div>
        </div>
      </div>

      {hasCard && (
        <SmallCard
          ref={cardRef}
          side={side}
          stops={stops}
          first={first}
          over={over}
          label={cardLabel({ hasStrip, hasLegend, hasCards: rail !== null })}
          stripRef={stripRef}
          strip={timeline}
          listRef={listRef}
          list={
            hasList && (
              <>
                {hasLegend && <LegendPanel layers={legendLayers} docked />}
                {rail && <WidgetRail {...rail} />}
              </>
            )
          }
        />
      )}

      <div
        ref={creditRef}
        className={styles.credit}
        data-over-card={(!side && hasCard) || undefined}
        data-beside-card={(side && hasCard) || undefined}
      >
        {credit}
      </div>
    </>
  );
}

/** What the card holds, as its name to a screen reader. */
function cardLabel({ hasStrip, hasLegend, hasCards }: { hasStrip: boolean; hasLegend: boolean; hasCards: boolean }): string {
  const parts = [hasStrip && "time", hasLegend && "legend", hasCards && "widgets"].filter((part) => part !== false);
  const said = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts.join("");
  return said.charAt(0).toUpperCase() + said.slice(1);
}
