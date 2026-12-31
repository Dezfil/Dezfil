"use client";

import {
  useCallback,
  useEffect,
  useReducer,
  useRef,
  useState,
} from "react";
import type { CameraHandle } from "../../map/camera-handle";
import type { SketchGeometry } from "@/lib/sketch/geometry";
import { formatDistanceKm, haversineKm } from "@/lib/geo-measure";
import {
  registerDraftFinish,
  useDrawMode,
  type DrawSelection,
} from "./draw-mode";
import type { SketchFeatureBody } from "./use-draw-session";
import type { UnsavedShape } from "./unsaved-shapes";
import type { SelectedSketchGeometry } from "./use-draw-integration";
import { useWaits } from "../unsaved/use-waits";
import { dragDraftOf, setDraft, takeBackPoint, theDraft, useDraft, vertexDraftOf, type VertexDraft } from "./draft";
import { circleRing, closeRing, rectangleRing, type Ground } from "./draft-geometry";
import { POINT_MARK_PX, selectionMarkFor } from "./selection-mark";
import { SelectedMark } from "./SelectedMark";
import { underPreview } from "../../map-preview/under-preview";
import styles from "./draw.module.css";

/**
 * The draft overlay: an SVG over the stage that owns the pointer only while
 * a shape tool is armed — the map beneath never sees those gestures, which
 * is what keeps popups, cluster zoom and double-click zoom out of a drawing
 * — and that renders the in-progress draft, the circle's ground-metre
 * readout, the selected shape's mark (every kind, from its own geometry)
 * and the selected polygon's vertex handles. Ground positions are the
 * truth; screen positions are projected through the camera bridge and
 * reprojected on every camera frame.
 *
 * On a map that takes no more changes only a shape that is being dragged out
 * is still finished. What was drawn goes on being shown, with the bar closed
 * too.
 */

/** Snap distance to a polygon's first vertex, in screen pixels. */
const SNAP_PX = 10;
/** Freehand sampling distance, in screen pixels. */
const SAMPLE_PX = 3;

type WaitingShape = Pick<UnsavedShape, "id" | "kind" | "geometry" | "refused">;
const NONE: readonly WaitingShape[] = [];

/** What hangs on the map itself, a pop-up or the marker of a search, is part
 * of the map and so lies under this overlay. It is still what the person sees
 * at that place, and means. */
function onTheMap(e: { clientX: number; clientY: number }): Element | null {
  return document.elementsFromPoint(e.clientX, e.clientY).find((el) => el.closest("[data-on-map]")) ?? null;
}

export function DrawOverlay({
  camera,
  commit,
  waiting = NONE,
  selectedGeometry,
  onMoveVertex,
}: {
  camera: CameraHandle | null;
  commit: (feature: SketchFeatureBody) => Promise<void>;
  /** Finished shapes that are not stored yet; they stay on the map. */
  waiting?: readonly WaitingShape[];
  /** The selected feature's geometry, ground truth from the sketch
   * read, whatever its kind; null while nothing is selected. */
  selectedGeometry: SelectedSketchGeometry | null;
  onMoveVertex: (
    selection: DrawSelection,
    vertexIndex: number,
    position: Ground,
  ) => Promise<void>;
}) {
  const mode = useDrawMode();
  const waits = useWaits() !== null;
  const svgRef = useRef<SVGSVGElement | null>(null);
  // The overlay's own client offset, held as state so projection during
  // render never touches a ref: measured on mount, on resize (the stage
  // edge animates size and position together), and re-checked per camera
  // frame, which also covers the drawer's slide.
  const [rect, setRect] = useState<{ left: number; top: number } | null>(
    null,
  );
  const draft = useDraft();
  const vertexDraft = vertexDraftOf(draft);
  const dragDraft = dragDraftOf(draft);
  const [cursor, setCursor] = useState<Ground | null>(null);
  const [draggingHandle, setDraggingHandle] = useState<{
    index: number;
    position: Ground;
  } | null>(null);
  const [, cameraTick] = useReducer((n: number) => n + 1, 0);

  const armedShape =
    mode.open &&
    mode.tool !== null &&
    mode.tool !== "hand" &&
    mode.tool !== "select";
  const takesPointer = armedShape && (!waits || dragDraft !== null);

  // Reproject on every camera frame — drafts and handles track the map.
  useEffect(() => {
    if (!camera) return;
    return camera.onCameraMove(() => {
      const el = svgRef.current;
      if (el) {
        const r = el.getBoundingClientRect();
        setRect((was) =>
          was && was.left === r.left && was.top === r.top
            ? was
            : { left: r.left, top: r.top },
        );
      }
      cameraTick();
    });
  }, [camera]);

  // Measured through a ref callback, not an effect keyed on mode: the
  // svg mounts and unmounts with what there is to draw, and a selection
  // on a page whose dock never opened must still measure — an effect
  // keyed on the dock left rect null there, and every projection
  // silently returned null (found by the browser round).
  const observerRef = useRef<ResizeObserver | null>(null);
  const measureRef = useCallback((el: SVGSVGElement | null) => {
    svgRef.current = el;
    observerRef.current?.disconnect();
    observerRef.current = null;
    if (!el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      setRect((was) =>
        was && was.left === r.left && was.top === r.top
          ? was
          : { left: r.left, top: r.top },
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    observerRef.current = observer;
  }, []);

  // A tool change abandons the draft (draw-mode.ts) and the ghost at the
  // pointer — adjusted during render (the documented reset-on-prop-change
  // pattern), never in an effect.
  const [cursorKey, setCursorKey] = useState<string>(
    `${mode.open}:${mode.tool ?? ""}`,
  );
  const nextKey = `${mode.open}:${mode.tool ?? ""}`;
  if (cursorKey !== nextKey) {
    setCursorKey(nextKey);
    setCursor(null);
  }

  const toGround = useCallback(
    (e: { clientX: number; clientY: number }): Ground | null =>
      camera ? camera.unproject({ x: e.clientX, y: e.clientY }) : null,
    [camera],
  );

  const toScreen = useCallback(
    (ground: Ground): { x: number; y: number } | null => {
      if (!camera || !rect) return null;
      const p = camera.project(ground);
      return { x: p.x - rect.left, y: p.y - rect.top };
    },
    [camera, rect],
  );

  const screenDistance = useCallback(
    (a: Ground, b: Ground): number => {
      const pa = toScreen(a);
      const pb = toScreen(b);
      if (!pa || !pb) return Infinity;
      return Math.hypot(pa.x - pb.x, pa.y - pb.y);
    },
    [toScreen],
  );

  const finishVertexDraft = useCallback(
    (draft: VertexDraft) => {
      setDraft(null);
      if (draft.tool === "line") {
        if (draft.positions.length < 2) return;
        void commit({
          kind: "line",
          geometry: { type: "LineString", coordinates: draft.positions },
        });
        return;
      }
      if (draft.positions.length < 3) return;
      void commit({
        kind: "polygon",
        geometry: {
          type: "Polygon",
          coordinates: [closeRing(draft.positions)],
        },
      });
    },
    [commit],
  );

  // Done finishes it too.
  useEffect(() => {
    registerDraftFinish(() => {
      const placed = vertexDraftOf(theDraft());
      if (placed) finishVertexDraft(placed);
    });
    return () => registerDraftFinish(null);
  }, [finishVertexDraft]);

  // Enter finishes a vertex draft; Backspace removes the last vertex.
  useEffect(() => {
    if (!armedShape || waits) return;
    const onKey = (e: KeyboardEvent) => {
      const placed = vertexDraftOf(theDraft());
      if (underPreview() || !placed) return;
      if (e.key === "Enter") {
        e.preventDefault();
        finishVertexDraft(placed);
      }
      if (e.key === "Backspace" || e.key === "Delete") {
        e.preventDefault();
        takeBackPoint();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [armedShape, waits, finishVertexDraft]);

  /** What of the map the pointer went down on, over which no shape begins. */
  const pressedRef = useRef<Element | null>(null);
  const onPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!armedShape || waits || e.button !== 0) return;
    pressedRef.current = onTheMap(e);
    if (pressedRef.current) return;
    const ground = toGround(e);
    if (!ground) return;
    const tool = mode.tool;
    if (tool === "rectangle" || tool === "circle" || tool === "freehand") {
      svgRef.current?.setPointerCapture(e.pointerId);
      setDraft({ tool, start: ground, current: ground, path: [ground] });
    }
  };

  const onPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!takesPointer) return;
    const ground = toGround(e);
    if (!ground) return;
    const dragged = dragDraftOf(theDraft());
    const meant = dragged ? null : onTheMap(e);
    e.currentTarget.style.cursor = !meant ? "" : meant.closest("button, a") ? "pointer" : "default";
    setCursor(meant ? null : ground);
    if (!dragged) return;
    const sampled =
      dragged.tool === "freehand" &&
      screenDistance(dragged.path[dragged.path.length - 1], ground) >= SAMPLE_PX;
    setDraft({
      ...dragged,
      current: ground,
      path: sampled ? [...dragged.path, ground] : dragged.path,
    });
  };

  const onPointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    const draft = dragDraftOf(theDraft());
    if (!draft) return;
    svgRef.current?.releasePointerCapture(e.pointerId);
    setDraft(null);
    if (draft.tool === "rectangle") {
      const p = toScreen(draft.start);
      const q = toScreen(draft.current);
      if (!p || !q || Math.abs(p.x - q.x) < 4 || Math.abs(p.y - q.y) < 4)
        return;
      void commit({
        kind: "rectangle",
        geometry: {
          type: "Polygon",
          coordinates: [rectangleRing(draft.start, draft.current)],
        },
      });
      return;
    }
    if (draft.tool === "circle") {
      const radiusKm = haversineKm(draft.start, draft.current);
      const p = toScreen(draft.start);
      const q = toScreen(draft.current);
      if (!p || !q || Math.hypot(p.x - q.x, p.y - q.y) < 4) return;
      void commit({
        kind: "circle",
        geometry: {
          type: "Polygon",
          coordinates: [circleRing(draft.start, radiusKm)],
        },
      });
      return;
    }
    // Freehand always closes into a polygon.
    if (draft.path.length >= 3)
      void commit({
        kind: "freehand",
        geometry: { type: "Polygon", coordinates: [closeRing(draft.path)] },
      });
  };

  /** The press was no drawing: the browser or a long press took it. */
  const onPointerCancel = () => {
    if (dragDraftOf(theDraft())) setDraft(null);
  };

  const onClick = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!armedShape || waits) return;
    if (onTheMap(e)) {
      // Not where a shape that was dragged from elsewhere ends on it.
      pressedRef.current?.closest<HTMLElement>("button, a")?.click();
      return;
    }
    const ground = toGround(e);
    if (!ground) return;
    const tool = mode.tool;
    if (tool === "point") {
      void commit({ kind: "point", geometry: { type: "Point", coordinates: ground } });
      return;
    }
    if (tool === "line" || tool === "polygon") {
      const placed = vertexDraftOf(theDraft());
      const draft =
        placed && placed.tool === tool
          ? placed
          : { tool, positions: [] as Ground[] };
      // Closing on the first vertex.
      if (
        tool === "polygon" &&
        draft.positions.length >= 3 &&
        screenDistance(draft.positions[0], ground) < SNAP_PX
      ) {
        finishVertexDraft(draft);
        return;
      }
      setDraft({ ...draft, positions: [...draft.positions, ground] });
    }
  };

  const onDoubleClick = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!armedShape || waits || onTheMap(e)) return;
    e.preventDefault();
    const placed = vertexDraftOf(theDraft());
    if (!placed) return;
    // The double-click's own second vertex is the duplicate.
    const positions =
      placed.positions.length > 1
        ? placed.positions.slice(0, -1)
        : placed.positions;
    finishVertexDraft({ ...placed, positions });
  };

  /* ---------- rendering ---------- */

  const path = (positions: Ground[], close: boolean): string => {
    const pts = positions
      .map((g) => toScreen(g))
      .filter((p): p is { x: number; y: number } => p !== null);
    if (!pts.length) return "";
    return (
      `M${pts.map((p) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(" L")}` +
      (close ? " Z" : "")
    );
  };

  const draftShapes: React.ReactNode[] = waiting.map(({ id, kind, geometry, refused }) => {
    const shape = selectionMarkFor(kind, geometry as SketchGeometry);
    if (shape?.shape === "outline")
      return (
        <path
          key={`waiting-${id}`}
          data-waiting={refused === undefined ? "" : "refused"}
          className={shape.closed ? styles.draftEdge : styles.draftLine}
          d={path(shape.trace, shape.closed)}
        />
      );
    const p = shape && toScreen(shape.position);
    return p && (
      <circle key={`waiting-${id}`} data-waiting={refused === undefined ? "" : "refused"} className={styles.draftGhost} cx={p.x} cy={p.y} r={6} />
    );
  });
  if ((armedShape || draft) && camera) {
    const pointer = waits ? null : cursor;
    if (mode.tool === "point" && pointer) {
      const p = toScreen(pointer);
      if (p)
        draftShapes.push(
          <circle key="ghost" className={styles.draftGhost} cx={p.x} cy={p.y} r={6} />,
        );
    }
    if (vertexDraft) {
      const snap =
        mode.tool === "polygon" &&
        vertexDraft.positions.length >= 3 &&
        pointer !== null &&
        screenDistance(vertexDraft.positions[0], pointer) < SNAP_PX;
      draftShapes.push(
        <path
          key="edge"
          className={
            vertexDraft.tool === "line" ? styles.draftLine : styles.draftEdge
          }
          d={path(vertexDraft.positions, false)}
        />,
      );
      if (pointer && !snap) {
        const last = vertexDraft.positions[vertexDraft.positions.length - 1];
        const a = toScreen(last);
        const b = toScreen(pointer);
        if (a && b)
          draftShapes.push(
            <line
              key="rubber"
              className={styles.draftRubber}
              x1={a.x}
              y1={a.y}
              x2={b.x}
              y2={b.y}
            />,
          );
      }
      vertexDraft.positions.forEach((g, i) => {
        const p = toScreen(g);
        if (!p) return;
        const first = i === 0 && vertexDraft.tool === "polygon";
        draftShapes.push(
          <circle
            key={`vx-${i}`}
            className={
              first && snap
                ? `${styles.draftVertex} ${styles.draftVertexSnap}`
                : styles.draftVertex
            }
            cx={p.x}
            cy={p.y}
            r={first && snap ? 6.5 : 4}
          />,
        );
      });
    }
    if (dragDraft) {
      if (dragDraft.tool === "rectangle")
        draftShapes.push(
          <path
            key="rect"
            className={styles.draftEdge}
            d={path(rectangleRing(dragDraft.start, dragDraft.current), true)}
          />,
        );
      if (dragDraft.tool === "freehand")
        draftShapes.push(
          <path
            key="free"
            className={styles.draftEdge}
            d={path(dragDraft.path, false)}
          />,
        );
      if (dragDraft.tool === "circle") {
        const radiusKm = haversineKm(dragDraft.start, dragDraft.current);
        const centre = toScreen(dragDraft.start);
        const edge = toScreen(dragDraft.current);
        if (centre && edge) {
          draftShapes.push(
            <path
              key="circle"
              className={styles.draftEdge}
              d={path(circleRing(dragDraft.start, radiusKm), true)}
            />,
            <line
              key="radius"
              className={styles.draftRubber}
              x1={centre.x}
              y1={centre.y}
              x2={edge.x}
              y2={edge.y}
            />,
            <text
              key="label"
              className={styles.draftLabel}
              x={edge.x + 12}
              y={edge.y - 10}
            >
              r ≈ {formatDistanceKm(radiusKm)}
            </text>,
          );
        }
      }
    }
  }

  // The selection mark: the outline every kind gets, from its own
  // geometry — a ring around a point, which has no extent — and the
  // vertex handles only where the rule grants them: one
  // per vertex, the closing duplicate excluded; dragging moves live,
  // release commits.
  const handles: React.ReactNode[] = [];
  const mark =
    selectedGeometry && camera && !armedShape
      ? selectionMarkFor(
          selectedGeometry.selection.kind,
          selectedGeometry.geometry,
        )
      : null;
  if (mark?.shape === "point") {
    const p = toScreen(mark.position);
    if (p)
      handles.push(
        <SelectedMark key="sel" cx={p.x} cy={p.y} r={POINT_MARK_PX} />,
      );
  }
  if (mark?.shape === "outline" && selectedGeometry) {
    const trace =
      draggingHandle !== null && !waits
        ? mark.trace.map((g, i) =>
            i === draggingHandle.index ||
            (draggingHandle.index === 0 && i === mark.trace.length - 1)
              ? draggingHandle.position
              : g,
          )
        : mark.trace;
    handles.push(
      <SelectedMark key="sel" d={path(trace, mark.closed)} />,
    );
    if (!waits) mark.handles.forEach((g, i) => {
      const p = toScreen(trace[i]);
      if (!p) return;
      handles.push(
        <circle
          key={`h-${i}`}
          className={styles.handle}
          cx={p.x}
          cy={p.y}
          r={5.5}
          role="button"
          aria-label={`Move vertex ${i + 1}`}
          onPointerDown={(e) => {
            e.stopPropagation();
            (e.target as Element).setPointerCapture(e.pointerId);
            setDraggingHandle({ index: i, position: g });
          }}
          onPointerMove={(e) => {
            if (!draggingHandle) return;
            const ground = toGround(e);
            if (ground)
              setDraggingHandle({ index: draggingHandle.index, position: ground });
          }}
          onPointerUp={() => {
            if (!draggingHandle) return;
            const { index, position } = draggingHandle;
            setDraggingHandle(null);
            void onMoveVertex(selectedGeometry.selection, index, position);
          }}
        />,
      );
    });
  }

  const hasHandles = !waits && mark?.shape === "outline" && mark.handles.length > 0;

  if (!mode.open && !selectedGeometry && !draftShapes.length) return null;
  return (
    <svg
      ref={measureRef}
      className={styles.overlay}
      data-drawing
      data-armed={takesPointer ? "" : undefined}
      // Decorative while drafting and while a selection mark has no
      // handle; EXPOSED while vertex handles exist — hiding the subtree
      // that holds role="button" handles removed them from the
      // accessibility tree entirely (browser round).
      aria-hidden={hasHandles ? undefined : true}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
      onPointerLeave={() => setCursor(null)}
    >
      {draftShapes}
      {handles}
    </svg>
  );
}
