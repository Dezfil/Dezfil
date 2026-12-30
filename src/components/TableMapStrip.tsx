"use client";

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { tablePictureWidth } from "@/lib/table-pictures/shape";
import type { TableListing } from "./api";
import { DataMotif, geometryFamilies } from "./gallery-icons";
import { PictureImage } from "./PictureImage";
import { readTableCardImage, tableCardImageAddress } from "./table-card-image";
import { TablePictureAsk } from "./table-picture-ask";
import { useShownTablePicture } from "./table-pictures-shown";
import { useTheme } from "./theme";
import gallery from "./gallery.module.css";

/** This many of the screen's own pixels lie across the strip; a strip without
 * a size gets the widest picture. */
function pixelsAcross(strip: Element): number {
  const width = typeof strip.getBoundingClientRect === "function" ? strip.getBoundingClientRect().width : 0;
  return width > 0 ? width * (window.devicePixelRatio || 1) : Infinity;
}

/** Tells whether an element is on the screen, in a tab that is looked at. */
function watch(element: Element, told: (seen: boolean) => void): () => void {
  let within = typeof IntersectionObserver === "undefined";
  const tell = () => told(within && document.visibilityState !== "hidden");
  const observer = within ? null : new IntersectionObserver((entries) => { within = entries.at(-1)!.isIntersecting; tell(); });
  observer?.observe(element);
  document.addEventListener("visibilitychange", tell);
  tell();
  return () => { observer?.disconnect(); document.removeEventListener("visibilitychange", tell); };
}

/**
 * The picture of a table as it is now, asked for once the strip is seen, or
 * null. It is kept with what it is of: when the table's data or the theme
 * changes, the one before is gone at once and the next is asked for. What is
 * no longer shown is let go of at once.
 */
function useTablePicture(table: TableListing, strip: RefObject<HTMLElement | null>): { src: string | null; onFailed: () => void } {
  const { theme } = useTheme();
  const { id } = table, spatial = !!table.geometryColumn;
  const of = `${id} ${table.file} ${theme}`;
  const [picture, setPicture] = useState<{ of: string; src: string } | null>(null);
  useEffect(() => {
    const element = strip.current;
    if (!spatial || !element) return;
    let src: string | null = null;
    const letGo = () => { if (src) URL.revokeObjectURL(src); src = null; };
    const ask = new TablePictureAsk(
      (signal, shown) => readTableCardImage(tableCardImageAddress(id, theme, tablePictureWidth(pixelsAcross(element))), signal, shown),
      (blob) => {
        letGo();
        if (blob) src = URL.createObjectURL(blob);
        setPicture(src === null ? null : { of, src });
      },
    );
    const unwatch = watch(element, (seen) => ask.view(seen));
    return () => {
      unwatch();
      ask.end();
      letGo();
    };
  }, [id, of, spatial, strip, theme]);
  return { src: picture?.of === of ? picture.src : null, onFailed: useCallback(() => setPicture(null), []) };
}

/**
 * The top of a table's card with a small map: where the table's data lies, on
 * the workspace's ground. The drawing of its kind of shapes stands there until
 * the picture comes, and stays for a table that has none, for whatever reason.
 */
export function TableMapStrip({ table }: { table: TableListing }) {
  const strip = useRef<HTMLDivElement>(null);
  const { src, onFailed } = useTablePicture(table, strip);
  useShownTablePicture(src !== null);
  return (
    <div ref={strip} className={gallery.mapStrip} data-table-strip={src ? "map" : "drawing"}>
      <DataMotif kinds={geometryFamilies(table.geometryType, table.geometryColumn)} />
      {src && <PictureImage address={src} src={src} onFailed={onFailed} />}
    </div>
  );
}
