"use client";

import {
  useRef,
  useState,
  type CSSProperties,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react";
import { useLingering } from "../ui/use-lingering";
import { StageButton, StageStack } from "../map/StageStack";
import { TooltipButton, useTooltipChoice } from "../map/tooltips";
import { useStageRoom } from "../map/use-stage-room";
import { DrawDock } from "./draw/DrawDock";
import { DrawPill } from "./draw/DrawPill";
import { DrawOverlay } from "./draw/DrawOverlay";
import { ShapesNotSaved } from "./draw/ShapesNotSaved";
import { closeDraw, openDraw } from "./draw/draw-mode";
import type { useDrawIntegration } from "./draw/use-draw-integration";
import type { CameraHandle } from "../map/camera-handle";
import type { NoticeTone } from "../use-transient-notice";
import { CompressIcon, ExpandIcon, FitIcon, PencilIcon } from "../ui/icons";
import type { SaveWatch } from "../save-again";
import { useStepLine } from "../auth/step-line";
import { useSaveLine } from "../use-save-line";
import { useBuilderPhone } from "./phone/builder-phone";
import { useWaits } from "./unsaved/use-waits";
import {
  SAVE_STATUS_EXIT_MS,
  SaveStatusChip,
  SaveStatusCorner,
} from "../ui/SaveStatusChip";
import styles from "./MapBuilder.module.css";

/**
 * The builder's stage furniture: the control stack (shared with the
 * published view) and the draw surface — everything the builder
 * positions over its own map viewport, and the corner the transient
 * status now stands in. The basemap credit belongs to the map it
 * credits and is drawn by `MapPresentation`, right after this.
 *
 * Extracted from MapBuilder at this piece's touch boundary, whole and
 * unchanged: the composition and the placement classes move, the camera
 * handle, the fullscreen state and the draw integration stay where they
 * are and arrive as props. The host owns placement, the components own
 * their boxes — the same division StageStack, BasemapCredit and
 * TimelineBar already keep, and the reason each surface can move its
 * stage edge without the furniture knowing.
 */
export function BuilderStageControls({
  cameraRef,
  bearing,
  pitch,
  onFitAll,
  mapFull,
  onMapFull,
  draw,
  drawCamera,
  saving: writing,
  saves,
  notice,
  cards,
}: {
  cameraRef: React.RefObject<CameraHandle | null>;
  bearing: number;
  pitch: number;
  onFitAll: () => void;
  mapFull: boolean;
  onMapFull: Dispatch<SetStateAction<boolean>>;
  draw: ReturnType<typeof useDrawIntegration>;
  drawCamera: CameraHandle | null;
  /** A tracked write is in flight: the count's own
   * indication, which stands until every write settles, failures
   * included, and has no Saved and no retry. */
  saving: boolean;
  /** What the edits still to be stored are doing. */
  saves: SaveWatch;
  /** The four-second notice channel: imports,
   * partial outcomes and failures, skipped members, stopped files,
   * dismissed PostGIS outcomes, source-edit confirmations, and drawing
   * confirmations, refusals and failures. A settled upload carries its
   * tone; a warning or failure reads in the chip's failure tone, and
   * stays until it is dismissed. */
  notice: string | { text: string; tone: NoticeTone; onDismiss?: () => void } | null;
  /** What the map says of its own state, over the line above. */
  cards?: ReactNode;
}) {
  // An edit that waits for the server has its own line in place of
  // "Saving…".
  const { waiting, line } = useSaveLine(saves);
  const phone = useBuilderPhone() !== null, waits = useWaits();
  const [tooltips, showTooltips] = useTooltipChoice();
  const { saving: stepping, line: stepLine } = useStepLine();
  const saving = writing && !waiting && !stepping;
  // The exit the header span had for free, because it kept its literal
  // mounted: the line is marked off the moment the counter settles, and
  // the words stay until the chip has closed on them, so a short write
  // does not flash unreadably. The counter
  // itself is untouched, and an idle chip is still height-zero.
  const savingWords = useLingering(saving, SAVE_STATUS_EXIT_MS);
  const pencilRef = useRef<HTMLButtonElement>(null);
  const room = useStageRoom();
  // The draw bar takes the top line while it is open, as high as its words
  // need: what the corner says stands under it.
  const [barHeight, setBarHeight] = useState<number | null>(null);
  return (
    <>
      {/* The stage stack (shared with the published view). Zoom, north
          and tilt come from the component; fit, fullscreen and draw are
          the builder's own — the assistant's door is the top bar's
          since 0115. Fit rides first — directly after tilt — matching
          the published toolbar's placement.

          The anchor is its own element on purpose. The stack's module
          sets position: relative (the basemap panel's anchor) and this
          module sets position: absolute (the canvas placement); on one
          element those are equal-specificity rules from two files, and
          which wins is decided by CSS emission order — which differs
          between the dev server and a production build. A wrapper makes
          the placement order-independent; e2e/stage-anchor.spec.ts holds
          it. */}
      <div className={styles.stageAnchor} data-builder-buttons="left" ref={room.hold("buttons")}>
        <StageStack cameraRef={cameraRef} bearing={bearing} pitch={pitch}>
          <StageButton
            action="Fit to data"
            icon={<FitIcon />}
            onClick={onFitAll}
          />
          <TooltipButton shown={tooltips} onChange={showTooltips} />
          {!phone && <StageButton
            className={styles.fullscreenBtn}
            action={mapFull ? "Exit fullscreen map" : "Fullscreen map"}
            icon={
              <>
                <ExpandIcon className={styles.expand} />
                <CompressIcon className={styles.compress} />
              </>
            }
            aria-pressed={mapFull}
            onClick={() => onMapFull((f) => !f)}
          />}
          {/* Draw: last in the stack, builder only — toggling opens the
            dock and starts a session. It waits for the map's camera: the
            stage shows before the canvas has loaded, and the overlay
            places every shape through the camera, so a shape drawn
            without one was dropped unsaved and unannounced. An open
            session can always be finished. A phone's builder has the whole
            screen and no drawing, so it has neither button. */}
          {(!phone || draw.mode.open) && <StageButton
            ref={pencilRef}
            action={draw.mode.open ? "Finish drawing" : waits ? `Draw: ${waits}` : "Draw"}
            icon={<PencilIcon />}
            aria-pressed={draw.mode.open}
            data-active={draw.mode.open || undefined}
            disabled={!draw.mode.open && (drawCamera === null || waits !== null)}
            onClick={() => (draw.mode.open ? closeDraw() : openDraw())}
          />}
        </StageStack>
      </div>
      {/* The stage's top-left overlay corner: ONE chip, and in it a line
          for each of the two channels the builder can have live at once,
          in the order the header spans stood in, each on its own
          lifetime. Neither suppresses the other — choosing between them
          would hide an in-flight save behind a notice's four seconds, or
          spend a notice's whole hold behind a save. */}
      <SaveStatusCorner
        className={styles.statusCorner}
        ref={room.hold("states")}
        style={barHeight === null ? undefined : ({ "--draw-bar-height": `${barHeight}px` } as CSSProperties)}
        data-save-status-corner
        data-under-draw-bar={draw.mode.open || undefined}
      >
        <div className={styles.stateCards}>{cards}<ShapesNotSaved session={draw.session} /></div>
        <SaveStatusChip
          channels={[
            {
              key: "saving",
              on: saving,
              message: savingWords ? { text: "Saving…" } : null,
            },
            line,
            stepLine,
            {
              key: "notice",
              message:
                notice === null
                  ? null
                  : typeof notice === "string"
                    ? { text: notice }
                    : {
                        text: notice.text,
                        ...(notice.tone === "ok" ? {} : { tone: "bad" as const, action: notice.onDismiss && { label: "Dismiss", run: notice.onDismiss } }),
                      },
              announce: true,
            },
          ]}
        />
      </SaveStatusCorner>
      {/* The draw surface: overlay beneath, the bar at the top and the
          pill of a shape selected without drawing above; all three read
          the draw-mode store. */}
      <DrawOverlay
        camera={drawCamera}
        commit={draw.session.commit}
        waiting={draw.session.waiting}
        selectedGeometry={draw.selectedRing}
        onMoveVertex={draw.moveVertex}
      />
      <DrawDock
        committedCount={draw.session.session?.committed.length ?? 0}
        layerName={draw.session.session?.layerName ?? null}
        onDeleteSelected={(sel) => void draw.session.deleteFeature(sel)}
        onHeight={setBarHeight}
        pencilRef={pencilRef}
      />
      <DrawPill onDeleteSelected={(sel) => void draw.session.deleteFeature(sel)} />
    </>
  );
}
