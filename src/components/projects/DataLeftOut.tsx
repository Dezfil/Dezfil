"use client";

import { useEffect, useState } from "react";
import { readList } from "../read-failure";
import { listNames } from "../sharing/share-model";
import type { ExportMapRow } from "./export-model";
import styles from "./ExportProjectDialog.module.css";

/** The names of what one map reads by dataset id, or null where that could
 * not be told. */
type MapReads = ReadonlyMap<string, string> | null;

const readsOf = (mapId: string, signal: AbortSignal): Promise<MapReads> =>
  readList<{ id: string; qualifiedName: string }>("read its data", `/api/maps/${mapId}/dependencies`, "datasets", { cache: "no-store", signal })
    .then((datasets) => new Map(datasets.map(({ id, qualifiedName }) => [id, qualifiedName])), () => null);

const NAMED = 3;
/** One map's line, or null while everything it reads is in the file. */
export function leftOutLine(map: string, reads: MapReads, included: ReadonlySet<string>): string | null {
  if (reads === null) return `Couldn’t check which datasets ${map} reads.`;
  const names = [...reads].filter(([id]) => !included.has(id)).map(([, name]) => name);
  if (names.length === 0) return null;
  const more = names.length - NAMED;
  const said = listNames(more > 0 ? [...names.slice(0, NAMED), `${more} more`] : names);
  return `${map} reads ${said}, which ${names.length === 1 ? "is" : "are"} not included.`;
}

/**
 * What the maps of an export read and the file does not hold: a dataset that
 * was not picked, or one that is in no project, as a drawing by somebody else
 * can be. A map without its data opens empty, so the review says it.
 */
export function DataLeftOut({ maps, included }: { maps: readonly ExportMapRow[]; included: ReadonlySet<string> }) {
  const [reads, setReads] = useState<ReadonlyMap<string, MapReads>>(new Map());
  useEffect(() => {
    const ended = new AbortController();
    void (async () => {
      // One after the other: each is worked out from the map's queries.
      for (const { id, layerCount } of maps) {
        if (layerCount === 0) continue;
        const read = await readsOf(id, ended.signal);
        if (ended.signal.aborted) return;
        setReads((known) => new Map(known).set(id, read));
      }
    })();
    return () => ended.abort();
  }, [maps]);
  const lines = maps.flatMap(({ id, name }) => (reads.has(id) ? leftOutLine(name, reads.get(id)!, included) ?? [] : []));
  return lines.map((line) => <div key={line} className={styles.callout} data-left-out>{line}</div>);
}
