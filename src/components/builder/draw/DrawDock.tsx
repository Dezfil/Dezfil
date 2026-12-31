"use client";

import { useCallback, type ReactNode, type RefObject } from "react";
import { flushSync } from "react-dom";
import { StageButton } from "../../map/StageStack";
import { useStageRoom } from "../../map/use-stage-room";
import { Button } from "../../ui/Button";
import { handFocusBack } from "../../ui/focus-for-now";
import {
  CursorIcon,
  DrawCircleIcon,
  DrawFreehandIcon,
  DrawLineIcon,
  DrawPointIcon,
  DrawRectangleIcon,
  HandIcon,
  VizPolygonIcon,
} from "../../ui/icons";
import { useWaits } from "../unsaved/use-waits";
import { DrawHintLine } from "./DrawHintLine";
import {
  armDrawTool,
  finishDraw,
  useDrawMode,
  type DrawSelection,
  type DrawTool,
} from "./draw-mode";
import { drawHint } from "./draw-words";
import styles from "./draw.module.css";

/**
 * The dock: one bar at the stage's top centre, there exactly while a
 * session runs. It holds hand, select, a divider, the six shape tools and
 * Done, and under them the line that explains the armed tool, the drawing
 * so far or the selected shape. On a map that takes no more changes the
 * tools are off, and the line says why.
 */

const TOOLS: {
  tool: DrawTool;
  action: string;
  icon: ReactNode;
}[] = [
  { tool: "hand", action: "Move the map", icon: <HandIcon /> },
  { tool: "select", action: "Select a drawn shape", icon: <CursorIcon /> },
  { tool: "point", action: "Draw points", icon: <DrawPointIcon /> },
  { tool: "line", action: "Draw a line", icon: <DrawLineIcon /> },
  { tool: "polygon", action: "Draw a polygon", icon: <VizPolygonIcon /> },
  {
    tool: "rectangle",
    action: "Draw a rectangle",
    icon: <DrawRectangleIcon />,
  },
  { tool: "circle", action: "Draw a circle", icon: <DrawCircleIcon /> },
  { tool: "freehand", action: "Draw freehand", icon: <DrawFreehandIcon /> },
];

/** Where the tools break into two lines on a narrow map: the second begins
 * with this one and ends with Done. */
const SECOND_LINE = 4;

export function DrawDock({
  committedCount,
  layerName,
  onDeleteSelected,
  onHeight,
  pencilRef,
}: {
  committedCount: number;
  layerName: string | null;
  onDeleteSelected: (selection: DrawSelection) => void;
  /** Hears how high the bar stands, for what keeps clear of it. */
  onHeight?: (height: number) => void;
  /** The button that opens drawing. It takes the focus over from Done
   * pressed by keyboard, where it is still there. */
  pencilRef?: RefObject<HTMLButtonElement | null>;
}) {
  const mode = useDrawMode(), waits = useWaits();
  const hold = useStageRoom().hold("draw");
  const measure = useCallback(
    (el: HTMLDivElement | null) => {
      if (!el) return;
      const letGo = hold(el);
      const observer = !onHeight || typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => onHeight(el.offsetHeight));
      observer?.observe(el);
      return () => {
        observer?.disconnect();
        if (letGo) letGo();
      };
    },
    [hold, onHeight],
  );
  if (!mode.open) return null;
  const group = (from: number, to?: number) =>
    TOOLS.slice(from, to).map(({ tool, action, icon }) => (
      <span key={tool} style={{ display: "contents" }}>
        {tool === "point" && <span className={styles.dockRule} aria-hidden />}
        <StageButton
          className={styles.dockBtn}
          action={waits ? `${action}: ${waits}` : action}
          icon={icon}
          aria-pressed={!waits && mode.tool === tool}
          disabled={waits !== null}
          onClick={() => armDrawTool(tool)}
        />
      </span>
    ));
  return (
    <div className={styles.dock} ref={measure} data-draw-bar>
      <div className={styles.dockTools} role="toolbar" aria-label="Draw tools">
        <span className={styles.dockGroup}>{group(0, SECOND_LINE)}</span>
        <span className={styles.dockGroup}>
          {group(SECOND_LINE)}
          <span className={styles.dockRule} aria-hidden />
          <Button
            className={styles.dockDone}
            // Enter here is Done, which finishes the draft itself; the
            // draft's own Enter would only finish it and take the press.
            onKeyDown={(e) => {
              if (e.key === "Enter") e.stopPropagation();
            }}
            onClick={(e) => {
              // The bar leaves with the focus on it, and in a window that
              // became a phone's the pencil leaves too. So the page is
              // drawn first, and the focus goes to what is there then.
              flushSync(finishDraw);
              if (e.detail === 0) handFocusBack(pencilRef?.current ?? null);
            }}
          >
            Done
          </Button>
        </span>
      </div>
      <div className={styles.dockHint} role="status">
        <DrawHintLine
          hint={waits ? { name: "Draw", text: waits } : drawHint(mode, { committedCount, layerName })}
          onDelete={onDeleteSelected}
        />
      </div>
    </div>
  );
}
