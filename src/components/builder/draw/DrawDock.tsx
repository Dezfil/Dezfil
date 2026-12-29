"use client";

import { useCallback, type ReactNode, type RefObject } from "react";
import { StageButton } from "../../map/StageStack";
import { Button } from "../../ui/Button";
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
 * so far or the selected shape.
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
  /** The button that opens drawing: it takes the focus over from Done. */
  pencilRef?: RefObject<HTMLButtonElement | null>;
}) {
  const mode = useDrawMode();
  const measure = useCallback(
    (el: HTMLDivElement | null) => {
      if (!el || !onHeight || typeof ResizeObserver === "undefined") return;
      const observer = new ResizeObserver(() => onHeight(el.offsetHeight));
      observer.observe(el);
      return () => observer.disconnect();
    },
    [onHeight],
  );
  if (!mode.open) return null;
  const group = (from: number, to?: number) =>
    TOOLS.slice(from, to).map(({ tool, action, icon }) => (
      <span key={tool} style={{ display: "contents" }}>
        {tool === "point" && <span className={styles.dockRule} aria-hidden />}
        <StageButton
          className={styles.dockBtn}
          action={action}
          icon={icon}
          aria-pressed={mode.tool === tool}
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
              finishDraw();
              // Pressed by keyboard, it leaves with the focus on it.
              if (e.detail === 0) pencilRef?.current?.focus();
            }}
          >
            Done
          </Button>
        </span>
      </div>
      <div className={styles.dockHint} role="status">
        <DrawHintLine
          hint={drawHint(mode, { committedCount, layerName })}
          onDelete={onDeleteSelected}
        />
      </div>
    </div>
  );
}
