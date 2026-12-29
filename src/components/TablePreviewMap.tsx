"use client";

import { useEffect, useState } from "react";
import type { TableFeaturesResult } from "@/lib/table-service";
import { readApiError } from "./api";
import { featureCountReadout } from "./feature-readout";
import { geometryKindWord } from "./geometry-class";
import { ErrorNote } from "./ui/ErrorNote";
import { PreviewRefusalPlate } from "./PreviewRefusalPlate";
import styles from "./TablePreviewMap.module.css";
import { serverUnreachable } from "./failure-copy";
import { FeaturePreviewMap } from "./map/FeaturePreviewMap";

/** What the map says on a table without geometry. The way to give it one
 * stands elsewhere on the page, once. */
export const NO_GEOMETRY_YET = "This table has no geometry yet.";

/** The preview's readout: the features drawn, the kind as a plain word
 * when the read names one, and the projection. */
export function previewReadout(result: TableFeaturesResult, crsAssumed: boolean): string[] {
  return [
    featureCountReadout(result),
    result.geometryType ? geometryKindWord(result.geometryType) : "",
    crsAssumed ? "WGS 84 assumed" : "EPSG:4326",
  ].filter(Boolean);
}

/**
 * The dataset detail's map preview: the table's features on a basemap,
 * fitted to their extent, with a truthful readout — including the "first N
 * of TOTAL" note when an over-cap table drew a capped subset.
 */
export function TablePreviewMap({
  name,
  crsAssumed,
  hasGeometry,
  file,
}: {
  name: string;
  crsAssumed: boolean;
  /** Without geometry nothing is read: the map says so at once. */
  hasGeometry: boolean;
  /** The data's file: another one is other data, read again in place. */
  file?: string;
}) {
  const [result, setResult] = useState<TableFeaturesResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(1);

  useEffect(() => {
    if (!hasGeometry) return;
    let cancelled = false;
    (async () => {
      try {
        let response: Response;
        try {
          response = await fetch(
            `/api/tables/${encodeURIComponent(name)}/features?sample=1`,
          );
        } catch {
          throw new Error(serverUnreachable("read the features"));
        }
        if (!response.ok) throw new Error(await readApiError(response));
        const body = (await response.json()) as TableFeaturesResult;
        if (!cancelled) {
          setResult(body);
          setError(null);
        }
      } catch (e) {
        if (!cancelled)
          setError(
            e instanceof Error
              ? e.message
              : serverUnreachable("read the features"),
          );
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [name, attempt, hasGeometry, file]);

  const shown = hasGeometry ? result : null;
  const readout = shown?.ok ? previewReadout(shown, crsAssumed) : null;

  return (
    <div className={styles.pane}>
      <FeaturePreviewMap
        geojson={
          shown?.ok && shown.geojson
            ? (shown.geojson as GeoJSON.GeoJSON)
            : null
        }
      >
        {hasGeometry && !result && !error && (
          <div className={styles.notice}>Reading features…</div>
        )}
        {hasGeometry && error && (
          <div className={styles.errorWrap}>
            <ErrorNote
              message={error}
              onRetry={() => {
                setError(null);
                setAttempt((n) => n + 1);
              }}
            />
          </div>
        )}
        {/* The refusal is stated, not whispered: the same notice scrim
            the loading message uses, with the sentence on its own plate
            and a mark beside it. The sentence is the API's, except on a
            table without geometry, which was not asked for its features. */}
        {!hasGeometry ? (
          <PreviewRefusalPlate reason={NO_GEOMETRY_YET} />
        ) : (
          result && !result.ok && <PreviewRefusalPlate reason={result.reason} />
        )}
        {readout && (
          <div className={styles.readout}>
            {readout.map((part, i) => (
              <span key={i} data-warn={i === 2 && crsAssumed ? "" : undefined}>
                {part}
              </span>
            ))}
          </div>
        )}
      </FeaturePreviewMap>
    </div>
  );
}
