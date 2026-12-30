"use client";

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import type { AttributionLine } from "@/lib/basemap";
import { PicturesCreditLine } from "./PictureCredit";

const Counts = createContext<((by: 1 | -1) => void) | null>(null);
const Credit = createContext<AttributionLine[]>([]);
const NO_CREDIT: AttributionLine[] = [];

/** Knows whether the page shows a table's picture, wherever in it the card
 * is, so that the line crediting their ground is there while one does. */
export function TablePicturesShown({ credit, children }: {
  /** What the ground of the pictures is credited to. */
  credit: AttributionLine[];
  children: ReactNode;
}) {
  const [shown, setShown] = useState(0);
  const count = useCallback((by: 1 | -1) => setShown((n) => n + by), []);
  return <Counts.Provider value={count}><Credit.Provider value={shown > 0 ? credit : NO_CREDIT}>{children}</Credit.Provider></Counts.Provider>;
}

/** Counts a card in while it shows its picture. */
export function useShownTablePicture(shown: boolean): void {
  const count = useContext(Counts);
  useEffect(() => {
    if (!shown || !count) return;
    count(1);
    return () => count(-1);
  }, [shown, count]);
}

/** The credit at the foot of the page; nothing while no picture is shown. */
export const TablePicturesCredit = () => <PicturesCreditLine lines={useContext(Credit)} placement="page" />;
