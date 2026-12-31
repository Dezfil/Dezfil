"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { DistributionBars } from "@/components/builder/Distribution";
import { PlayIcon, PauseIcon, XIcon } from "@/components/ui/icons";
import {
  formatTimeMs,
  timeGranularity,
  type TimeWindowMs,
} from "@/lib/time";
import { DAY_MS, daySpan } from "@/lib/whole-days";
import { nudged, pulled, reached, slice, slid } from "./timeline-window";
import styles from "./TimelineBar.module.css";

/**
 * The map-docked timeline, shared by the builder and the published view:
 * the field's histogram over its full extent, a draggable window (edges
 * and the band as a whole), play/pause with adjustable speed, and a loop.
 * Live window moves go out through `onWindow` every frame — the canvas
 * applies them on the GPU; nothing else re-renders. `onSettle` fires when
 * a gesture or playback stops: the builder persists the window there, and a
 * published page counts its cards under it.
 */

export const TIMELINE_SPEEDS = [0.5, 1, 2, 4, 8] as const;

/** Full extent sweeps in this long at speed 1. */
const BASE_SWEEP_MS = 30_000;

interface Props {
  /** Widget heading — the temporal field (and, if useful, the layer). */
  title: string;
  extent: [number, number];
  /** The field holds plain days. The window is then whole days, one at least,
   * and moves by days: its ends are the first and the last of them, each at
   * its midnight, where the rows of that day lie. */
  days?: boolean;
  bins: number[];
  /** The settled window; open ends mean the extent edge. */
  window: TimeWindowMs;
  speed: number;
  onWindow: (win: [number, number]) => void;
  onSettle: (
    win: [number, number],
  ) => void | boolean | Promise<void | boolean>;
  onSpeed?: (speed: number) => void;
  /** Builder only: take the timeline off the map, back to the filter row. */
  onClose?: () => void;
}

type DragMode = "lo" | "hi" | "band";

export function TimelineBar({
  title,
  extent,
  days = false,
  bins,
  window: settled,
  speed,
  onWindow,
  onSettle,
  onSpeed,
  onClose,
}: Props) {
  // On days the strip works from the midnight the first day begins at to the
  // midnight the last one ends at, so that a day has a width to be seen and
  // grabbed by. `out` names the last day itself again.
  const unit = days ? DAY_MS : 0;
  const lo0 = extent[0];
  const hi0 = extent[1] + unit;
  const span = Math.max(hi0 - lo0, 1);
  const out = useCallback(
    ([lo, hi]: [number, number]): [number, number] => [lo, hi - unit],
    [unit],
  );
  const clamp = useCallback(
    (v: number) => Math.min(Math.max(v, lo0), hi0),
    [lo0, hi0],
  );
  const normalize = useCallback(
    (w: TimeWindowMs): [number, number] => {
      if (!days) return [clamp(w[0] ?? lo0), clamp(w[1] ?? hi0)];
      const [lo, hi] = daySpan([w[0] ?? lo0, w[1] ?? hi0 - DAY_MS]);
      return [Math.min(clamp(lo), hi0 - DAY_MS), Math.max(clamp(hi), lo0 + DAY_MS)];
    },
    [clamp, days, lo0, hi0],
  );

  const onWindowRef = useRef(onWindow);
  const onSettleRef = useRef(onSettle);
  useEffect(() => {
    onWindowRef.current = onWindow;
    onSettleRef.current = onSettle;
  }, [onWindow, onSettle]);

  // The live window: state for the labels/band, a ref for the loop and
  // drags so per-frame math never reads stale renders.
  const [win, setWin] = useState<[number, number]>(() => normalize(settled));
  const winRef = useRef(win);
  const settledRef = useRef(settled);
  const revisionRef = useRef(0);
  const apply = useCallback((next: [number, number]) => {
    revisionRef.current += 1;
    winRef.current = next;
    setWin(next);
    onWindowRef.current(out(next));
  }, [out]);

  const settle = useCallback(
    (next: [number, number]) => {
      const revision = revisionRef.current;
      void (async () => {
        let accepted: void | boolean = false;
        try {
          accepted = await onSettleRef.current(out(next));
        } catch {
          accepted = false;
        }
        if (accepted !== false || revision !== revisionRef.current) return;
        const authoritative = normalize(settledRef.current);
        revisionRef.current += 1;
        winRef.current = authoritative;
        setWin(authoritative);
        onWindowRef.current(out(authoritative));
      })();
    },
    [normalize, out],
  );

  // A settled-window change from outside (undo, filter edit, another
  // client) resets the live window. The state is a display mirror of the
  // gesture/playback ref — syncing it when the settled prop moves is the
  // point, not an accident.
  const settledKey = `${settled[0]} ${settled[1]} ${lo0} ${hi0}`;
  useEffect(() => {
    settledRef.current = settled;
    revisionRef.current += 1;
    const next = normalize(settled);
    winRef.current = next;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setWin(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settledKey]);

  const [playing, setPlaying] = useState(false);
  const speedRef = useRef(speed);
  useEffect(() => {
    speedRef.current = speed;
  }, [speed]);

  // The playback loop: advance the window by wall-clock time, loop at the
  // end. Runs on animation frames; every step goes through `apply`, so the
  // canvas and the labels stay in lockstep. On days the window stands on one
  // until the sweep has come to the next.
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let last = performance.now();
    let at = winRef.current[0];
    const tick = (now: number) => {
      const dt = now - last;
      last = now;
      const [lo, hi] = winRef.current;
      let width = hi - lo;
      if (width >= span) {
        // A full-extent window has nothing to sweep — start with a slice.
        width = slice([lo0, hi0], unit);
        at = lo0;
      } else {
        // Moved by somebody else meanwhile, it goes on from there.
        if (reached(at, unit) !== lo) at = lo;
        at += dt * (span / BASE_SWEEP_MS) * speedRef.current;
        if (reached(at, unit) + width > hi0) at = lo0; // loop
      }
      const next = reached(at, unit);
      if (next !== lo || next + width !== hi) apply([next, next + width]);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, span, lo0, hi0, unit, apply]);

  const pause = useCallback(() => {
    setPlaying(false);
    settle(winRef.current);
  }, [settle]);

  // Keyboard nudges settle on a pause in the tapping, not per keystroke —
  // ten taps must not be ten writes (verification finding). Pointer
  // gestures and playback flushes clear it: their own settle covers it.
  const keySettle = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearKeySettle = () => {
    if (keySettle.current) clearTimeout(keySettle.current);
    keySettle.current = null;
  };
  const queueKeySettle = () => {
    clearKeySettle();
    keySettle.current = setTimeout(() => {
      keySettle.current = null;
      settle(winRef.current);
    }, 600);
  };
  const flushKeySettle = () => {
    if (!keySettle.current) return;
    clearKeySettle();
    settle(winRef.current);
  };
  useEffect(() => clearKeySettle, []);

  // Window drags: edges resize, the band slides the whole window. Commit
  // on release — dragging must never write.
  const trackRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ mode: DragMode; startX: number; at: [number, number] } | null>(null);

  const beginDrag = (mode: DragMode, e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (playing) setPlaying(false); // grabbing the window takes over
    clearKeySettle(); // the release's settle covers any pending nudges
    drag.current = { mode, startX: e.clientX, at: winRef.current };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };

  const onDragMove = (e: React.PointerEvent) => {
    const d = drag.current;
    const width = trackRef.current?.clientWidth;
    if (!d || !width) return;
    const dv = ((e.clientX - d.startX) / width) * span;
    apply(d.mode === "band" ? slid(d.at, dv, [lo0, hi0], unit) : pulled(d.at, d.mode, dv, [lo0, hi0], unit));
  };

  const endDrag = () => {
    if (!drag.current) return;
    drag.current = null;
    settle(winRef.current);
  };

  // Arrow keys nudge a handle by 1% of the extent; the settle trails the
  // last tap (or the handle's blur), so a burst of taps writes once.
  const keyNudge = (edge: "lo" | "hi", e: React.KeyboardEvent) => {
    const dir =
      e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!dir) return;
    e.preventDefault();
    apply(nudged(winRef.current, edge, dir, [lo0, hi0], unit));
    queueKeySettle();
  };

  const granularity = days ? "date" : timeGranularity(span);
  const [first, last] = out(win);
  const pct = (v: number) => `${((v - lo0) / span) * 100}%`;
  const widthPct = (w: number) => `${(w / span) * 100}%`;
  const speeds = TIMELINE_SPEEDS as readonly number[];
  const nextSpeed = () =>
    speeds[(speeds.indexOf(speed) + 1) % speeds.length] ?? 1;

  // Hiding mid-play (or mid-tap-burst) settles the window first.
  const close = () => {
    if (playing) {
      setPlaying(false);
      clearKeySettle();
      settle(winRef.current);
    } else {
      flushKeySettle();
    }
    onClose?.();
  };

  return (
    <div className={styles.bar} data-testid="timeline">
      <div className={styles.head}>
        <span className={styles.title}>{title}</span>
        <span className={styles.readout} data-testid="timeline-window">
          {formatTimeMs(first, granularity)}
          {!(days && first === last) && ` – ${formatTimeMs(last, granularity)}`}
        </span>
        {onClose && (
          <button
            className={styles.iconBtn}
            onClick={close}
            aria-label="Hide timeline"
            data-hint="Hide timeline"
          >
            <XIcon />
          </button>
        )}
      </div>
      <div className={styles.body}>
        <button
          className={styles.playBtn}
          onClick={() => {
            if (playing) {
              pause();
            } else {
              clearKeySettle(); // the pause's settle will cover it
              setPlaying(true);
            }
          }}
          aria-label={playing ? "Pause" : "Play"}
          data-hint={playing ? "Pause" : "Play"}
        >
          {playing ? <PauseIcon /> : <PlayIcon />}
        </button>
        <button
          className={styles.speedBtn}
          onClick={() => onSpeed?.(nextSpeed())}
          aria-label="Playback speed"
          data-hint="Playback speed"
        >
          {speed}×
        </button>
        <div
          className={styles.track}
          ref={trackRef}
          style={{ "--window-share": (win[1] - win[0]) / span } as CSSProperties}
          onPointerMove={onDragMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
        >
          <div className={styles.histFill}>
            <DistributionBars bins={bins} from={lo0} to={hi0} highlight={win} />
          </div>
          <div className={styles.baseline} />
          <div
            className={styles.band}
            style={{ left: pct(win[0]), width: widthPct(win[1] - win[0]) }}
            onPointerDown={(e) => beginDrag("band", e)}
          />
          <div
            className={styles.handle}
            style={{ left: pct(win[0]) }}
            onPointerDown={(e) => beginDrag("lo", e)}
            onKeyDown={(e) => keyNudge("lo", e)}
            onBlur={flushKeySettle}
            role="slider"
            tabIndex={0}
            aria-label="Window start"
            aria-valuemin={lo0}
            aria-valuemax={extent[1]}
            aria-valuenow={first}
            aria-valuetext={formatTimeMs(first, granularity)}
          />
          <div
            className={styles.handle}
            style={{ left: pct(win[1]) }}
            onPointerDown={(e) => beginDrag("hi", e)}
            onKeyDown={(e) => keyNudge("hi", e)}
            onBlur={flushKeySettle}
            role="slider"
            tabIndex={0}
            aria-label="Window end"
            aria-valuemin={lo0}
            aria-valuemax={extent[1]}
            aria-valuenow={last}
            aria-valuetext={formatTimeMs(last, granularity)}
          />
        </div>
      </div>
      <div className={styles.extent}>
        <span>{formatTimeMs(lo0, granularity)}</span>
        <span>{formatTimeMs(extent[1], granularity)}</span>
      </div>
    </div>
  );
}
