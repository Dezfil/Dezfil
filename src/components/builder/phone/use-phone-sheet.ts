"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from "react";
import type { FitPadding } from "@/lib/fit-camera";
import type { Viewport } from "@/lib/metadata/maps";
import { useScreenKeyboard } from "../../phone/screen-keyboard";
import { useBuilderPhone, usePageSide, type BuilderPhoneShape } from "./builder-phone";
import { AT_REST, follow, sheetClear, sheetInsets, sheetStops, viewOnPhone, type SheetNews } from "./sheet-stops";
import { showTypedField } from "./typed-field";

/** The builder's card on a phone, as its parts read it. */
export interface PhoneSheet {
  shape: BuilderPhoneShape;
  /** The page's size: the map has all of it. */
  page: { width: number; height: number };
  stops: readonly number[];
  at: number;
  /** Tools or the assistant is up in the card. */
  helper: boolean;
  /** What covers the map at each edge, once the card rests. */
  covered: FitPadding;
  go: (stop: number) => void;
  /** Stand under a finger, between the stops. */
  stand: (height: number) => void;
  onPulled: (pulled: boolean) => void;
}

/** The page carries the card's height: the credit, the time strip and the
 * helpers that come up in the card stand by it. */
const stand = (height: number) => document.body.style.setProperty("--builder-sheet", `${height}px`);
/** What the lowest stop hides: the panel, and of a helper all but its header. */
const hiddenLow = (el: Element) =>
  !!el.closest('[role="tabpanel"], [data-recipe-drawer], [data-assistant-pane]') && !el.closest("[data-face-head]");
const onPulled = (pulled: boolean) => void document.body.toggleAttribute("data-builder-sheet-pulled", pulled);

/**
 * The map builder on a phone: the map has the screen, and the panel is one
 * card at its foot, or at the right of a phone on its side. Null in a window
 * wide enough for both. It marks the page, and every part of the builder
 * takes its phone's form from that mark, never from a screen's width.
 */
export function usePhoneSheet(now: { helper: boolean } & SheetNews): PhoneSheet | null {
  const shape = useBuilderPhone();
  const width = usePageSide("width");
  const height = usePageSide("height");
  const stops = useMemo(() => (shape === null ? null : sheetStops(shape, height)), [shape, height]);
  const [rest, setRest] = useState(AT_REST);
  // At the side the card stands beside the map and covers none of it.
  const followed = follow(rest, { ...now, overMap: shape === "foot" ? now.overMap : rest.overMap });
  if (followed !== rest) setRest(followed);
  const at = stops === null ? 0 : Math.min(followed.at, stops.length - 1);
  // Most phones lay their keyboard over the page and leave the window its
  // size: the card stands on the keys then (PhoneSheet.module.css).
  useScreenKeyboard(shape !== null, showTypedField);

  useLayoutEffect(() => {
    if (shape === null || stops === null) return;
    const { body } = document;
    body.setAttribute("data-builder-phone", shape);
    body.setAttribute("data-builder-sheet", String(at));
    body.style.setProperty("--builder-clear", `${sheetClear(shape, stops, at)}px`);
    stand(stops[at]);
  }, [shape, stops, at]);
  useLayoutEffect(() => {
    if (shape === null) return;
    const { body } = document;
    return () => {
      for (const name of ["data-builder-phone", "data-builder-sheet", "data-builder-sheet-pulled"]) body.removeAttribute(name);
      for (const name of ["--builder-sheet", "--builder-clear"]) body.style.removeProperty(name);
    };
  }, [shape]);

  const go = useCallback((stop: number) => {
    if (stops === null) return;
    const next = Math.max(0, Math.min(stops.length - 1, stop));
    setRest((was) => ({ ...was, at: next }));
    // A pull that ends where it began changes no state, and must still land.
    stand(stops[next]);
  }, [stops]);

  // The keyboard goes on into what the lowest stop hides: the card comes up
  // to show it.
  useEffect(() => {
    if (shape === null || at > 0) return;
    const onFocus = ({ target }: FocusEvent) => {
      if (target instanceof Element && target.matches(":focus-visible") && hiddenLow(target)) go(1);
    };
    document.addEventListener("focusin", onFocus);
    return () => document.removeEventListener("focusin", onFocus);
  }, [shape, at, go]);

  return useMemo(
    () =>
      shape === null || stops === null
        ? null
        : { shape, page: { width, height }, stops, at, helper: now.helper, covered: sheetInsets(shape, stops, at), go, stand, onPulled },
    [shape, width, height, stops, at, now.helper, go],
  );
}

/** Where the map opens: as saved in a wide window, and on a phone the same
 * ground in the part the card leaves open. */
export function openingView(saved: Viewport, sheet: PhoneSheet | null): Viewport {
  return sheet === null ? saved : viewOnPhone(saved, sheet.page, sheet.covered);
}
