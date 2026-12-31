"use client";

import { useRef, type ReactNode } from "react";
import { TabPanel, Tabs, type TabSpec } from "../ui/Tabs";
import { HeldSettings } from "../document-states/waiting";
import { useWaits } from "./unsaved/use-waits";
import { useCardPull } from "../viewer/small/use-card-pull";
import type { RailTab } from "./builder-shell-state";
import type { PhoneSheet } from "./phone/use-phone-sheet";
import phone from "./phone/PhoneSheet.module.css";
import styles from "./MapBuilder.module.css";

/**
 * The builder's panel: the four tabs and what the chosen one holds. In a wide
 * window it stands at the map's left. On a phone it is the card over the map:
 * a tab brings it up, the open tab pressed again puts it away, and its handle
 * is pulled. The contents are the same elements in both, so a window that is
 * resized keeps what stands in them.
 */
export function InspectorCard({
  tabs,
  tab,
  onTab,
  sheet,
  children,
}: {
  tabs: readonly TabSpec<RailTab>[];
  tab: RailTab;
  onTab: (tab: RailTab) => void;
  /** The card on a phone; null where the panel stands beside the map. */
  sheet: PhoneSheet | null;
  children: ReactNode;
}) {
  const card = useRef<HTMLElement>(null);
  const waits = useWaits();
  const choose = (next: RailTab) => {
    if (sheet === null) return onTab(next);
    if (next === tab && sheet.at > 0) return sheet.go(0);
    onTab(next);
    sheet.go(Math.max(sheet.at, 1));
  };
  return (
    <aside
      ref={card}
      className={sheet ? phone.sheet : styles.rail}
      data-builder-pane
      data-side={sheet?.shape === "side" || undefined}
      data-low={sheet?.at === 0 || undefined}
      data-helper={sheet?.helper || undefined}
    >
      {sheet && <SheetHandle card={card} sheet={sheet} controls={`builder-panel-${tab}`} />}
      <Tabs
        group="builder"
        label="Builder panels"
        className={sheet ? phone.head : styles.tabs}
        fill
        value={tab}
        onChange={choose}
        tabs={tabs}
      />
      <TabPanel group="builder" value={tab} className={sheet ? phone.body : styles.railContent}>
        {waits && <p className={styles.waits} role="note" data-map-waits>{waits}</p>}
        {/* A layer's own settings are held in its card: the list goes on being read. */}
        {tab === "layers" ? children : <HeldSettings key={tab} waits={waits}>{children}</HeldSettings>}
      </TabPanel>
    </aside>
  );
}

function SheetHandle({ card, sheet, controls }: { card: React.RefObject<HTMLElement | null>; sheet: PhoneSheet; controls: string }) {
  const { stops, at, go, stand, onPulled } = sheet;
  const pull = useCardPull({ card, stops, at, first: 0, go, stand, onPulled });
  const atTop = at === stops.length - 1;
  return (
    <button
      type="button"
      className={phone.handle}
      aria-label={atTop ? "Show less" : "Show more"}
      aria-expanded={at > 0}
      aria-controls={sheet.helper ? undefined : controls}
      {...pull}
    />
  );
}
