"use client";

import { useEffect, useState } from "react";
import { readJson } from "../read-failure";
import { Spinner } from "../Spinner";
import { listNames } from "../sharing/share-model";
import type { ExportMapRow } from "./export-model";
import styles from "./ExportProjectDialog.module.css";

/** What one map reads, or null where that could not be told. */
type MapReads = {
  /** The names of the datasets by their ids. */
  named: ReadonlyMap<string, string>;
  /** How many more there are that the person does not reach. */
  unavailable: number;
} | null;

const readsOf = (mapId: string, signal: AbortSignal): Promise<MapReads> =>
  readJson<{ datasets: { id: string; qualifiedName: string }[]; unavailable: number }>("read its data", `/api/maps/${mapId}/dependencies`, { cache: "no-store", signal })
    .then(({ datasets, unavailable }) => ({ named: new Map(datasets.map(({ id, qualifiedName }) => [id, qualifiedName])), unavailable }))
    .catch(() => null);

const NAMED = 3;
/** One map's lines: none while everything it reads is in the file. */
export function leftOutLines(map: string, reads: MapReads, included: ReadonlySet<string>): string[] {
  if (reads === null) return [`Couldn’t check which datasets ${map} reads.`];
  const names = [...reads.named].filter(([id]) => !included.has(id)).map(([, name]) => name), unseen = reads.unavailable;
  const more = names.length - NAMED;
  const said = listNames(more > 0 ? [...names.slice(0, NAMED), `${more} more`] : names);
  return [
    ...(names.length ? [`${map} reads ${said}, which ${names.length === 1 ? "is" : "are"} not included.`] : []),
    ...(unseen === 1 ? [`${map} reads a dataset that is deleted or not shared with you. It is not included.`]
      : unseen ? [`${map} reads ${unseen} datasets that are deleted or not shared with you. They are not included.`] : []),
  ];
}

/**
 * What the maps of an export read and the file does not hold: a dataset that
 * was not picked, one that is in no project, and one that the person does not
 * reach, as a drawing by somebody else can be. A map without its data opens
 * empty, so the review says it, and says that it is still checking until the
 * last map has its answer.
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
  const lines = maps.flatMap(({ id, name }) => (reads.has(id) ? leftOutLines(name, reads.get(id)!, included) : []));
  const checking = maps.some(({ id, layerCount }) => layerCount > 0 && !reads.has(id));
  return <>
    {lines.map((line) => <div key={line} className={styles.callout} data-left-out>{line}</div>)}
    {checking && <p className={styles.stateHint} role="status" data-checking><Spinner /> Checking which datasets the maps read…</p>}
  </>;
}
