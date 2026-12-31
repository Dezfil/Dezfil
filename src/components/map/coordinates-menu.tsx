"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import type * as maplibregl from "@/lib/maplibre";
import { CopyIcon } from "../ui/icons";
import kit from "../ui/Menu.module.css";
import styles from "./coordinates-menu.module.css";

/** How a surface writes a place: the builder longitude first, for SQL, and a
 * published page latitude first, as people say it. */
export type WritePlace = (place: { lng: number; lat: number }) => string;

/** How long the answer stands before the menu leaves by itself. */
const ANSWER_MS = 1400;
const EDGE = 8;

interface Asked { x: number; y: number; text: string; into: Element }

/**
 * The menu of one place on the map: a right-click, or on a touch screen a long
 * press, offers its coordinates to copy. The status bar gives those under the
 * pointer, which moves on the way to it and which a touch screen has none of.
 * The map library tells of both gestures as one, and of neither after a drag.
 * While a shape is drawn the drawing lies over the map and takes the pointer,
 * so the gesture is heard there.
 */
export function useCoordinatesMenu(mapRef: RefObject<maplibregl.Map | null>, write: WritePlace | undefined): ReactNode {
  const [asked, setAsked] = useState<Asked | null>(null);
  const writeRef = useRef(write);
  useEffect(() => { writeRef.current = write; }, [write]);
  const offered = write !== undefined;

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !offered) return;
    const ask = ({ clientX: x, clientY: y }: MouseEvent, place: { lng: number; lat: number }) => {
      const canvas = map.getContainer();
      setAsked({
        x, y, text: writeRef.current!(place),
        // A published page has a tone of its own, which the document has not.
        into: canvas.closest("[data-viewer-small]") ?? canvas.closest("[data-published-view]") ?? document.body,
      });
    };
    const onAsk = (event: maplibregl.MapMouseEvent) => {
      ask(event.originalEvent, event.lngLat);
      swallowTheLift(map.getContainer());
    };
    const onDrawing = (event: MouseEvent) => {
      if (!drawingAt(event)) return;
      event.preventDefault();
      const { left, top } = map.getContainer().getBoundingClientRect();
      ask(event, map.unproject([event.clientX - left, event.clientY - top]));
    };
    const close = () => setAsked(null);
    document.addEventListener("contextmenu", onDrawing);
    map.on("contextmenu", onAsk);
    map.on("movestart", close);
    return () => {
      document.removeEventListener("contextmenu", onDrawing);
      map.off("contextmenu", onAsk);
      map.off("movestart", close);
      close();
    };
  }, [mapRef, offered]);

  const close = useCallback(() => setAsked(null), []);
  if (!asked) return null;
  const { into, ...place } = asked;
  return createPortal(<PlaceMenu key={`${place.x} ${place.y} ${place.text}`} {...place} onClose={close} />, into);
}

/** The drawing the pointer is on, while a tool that draws is on. */
const drawingAt = (event: Event) => (event.target as Element | null)?.closest?.<SVGElement>("svg[data-armed]") ?? null;

/** The finger that lifts after a long press is not a tap on what lies there. */
function swallowTheLift(surface: HTMLElement | SVGElement): void {
  const swallow = (event: Event) => event.stopPropagation();
  surface.addEventListener("click", swallow, { capture: true, once: true });
  surface.ownerDocument.addEventListener("pointerdown", () => surface.removeEventListener("click", swallow, true), { capture: true, once: true });
}

export function PlaceMenu({ x, y, text, onClose }: Omit<Asked, "into"> & { onClose: () => void }) {
  const menu = useRef<HTMLDivElement>(null);
  const numbers = useRef<HTMLSpanElement>(null);
  const [answer, setAnswer] = useState<"copied" | "select" | null>(null);

  // Beside the place, and wholly on the page.
  useLayoutEffect(() => {
    const el = menu.current;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect();
    el.style.left = `${Math.max(EDGE, Math.min(x, window.innerWidth - width - EDGE))}px`;
    el.style.top = `${y + height + EDGE > window.innerHeight ? Math.max(EDGE, y - height) : y}px`;
    const before = document.activeElement as HTMLElement | null;
    el.querySelector("button")?.focus({ preventScroll: true });
    return () => { if (el.contains(document.activeElement)) before?.focus?.({ preventScroll: true }); };
  }, [x, y]);

  useEffect(() => {
    const elsewhere = (event: Event) => {
      if (menu.current?.contains(event.target as Node)) return;
      const drawing = drawingAt(event);
      if (drawing) {
        // The press closes the menu and draws nothing.
        event.stopPropagation();
        swallowTheLift(drawing);
      }
      onClose();
    };
    const onKey = (event: KeyboardEvent) => {
      // The focus goes on to the page, and the menu does not stay behind.
      if (event.key === "Tab") onClose();
      if (event.key !== "Escape") return;
      // It closes this menu and nothing around it.
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    document.addEventListener("pointerdown", elsewhere, true);
    document.addEventListener("keydown", onKey, true);
    window.addEventListener("resize", onClose);
    return () => {
      document.removeEventListener("pointerdown", elsewhere, true);
      document.removeEventListener("keydown", onKey, true);
      window.removeEventListener("resize", onClose);
    };
  }, [onClose]);

  useEffect(() => {
    if (answer !== "copied") return;
    const timer = setTimeout(onClose, ANSWER_MS);
    return () => clearTimeout(timer);
  }, [answer, onClose]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setAnswer("copied");
    } catch {
      // A page over plain http has no clipboard to write to: the numbers are
      // selected, which the browser may still copy, or else the person.
      window.getSelection()?.selectAllChildren(numbers.current!);
      setAnswer(document.execCommand("copy") ? "copied" : "select");
    }
  };

  return (
    <div ref={menu} className={`${kit.sheet} ${styles.menu}`} role="menu" aria-label="This place" style={{ left: x, top: y }}>
      <span ref={numbers} className={styles.numbers}>{text}</span>
      <button type="button" role="menuitem" className={`${kit.item} ${styles.row}`} onClick={() => void copy()}>
        <span className={kit.icon} aria-hidden="true"><CopyIcon /></span>
        <span className={kit.text} aria-live="polite">
          <span className={kit.label}>{answer === "copied" ? "Copied" : "Copy coordinates"}</span>
          {answer === "select" && <span className={kit.description}>This browser does not let the page copy. The numbers are selected: copy them yourself.</span>}
        </span>
      </button>
    </div>
  );
}
