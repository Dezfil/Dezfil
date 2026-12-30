"use client";

import { useEffect, useState } from "react";
import type { Bbox } from "@/lib/bbox";
import type { MiniViewport } from "./MiniMap";
import type { RectStart } from "./mini-map-start";

async function read(url: string): Promise<Record<string, unknown> | null> {
  try {
    const response = await fetch(url, { cache: "no-store" });
    return response.ok ? ((await response.json()) as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** What one import of a source may cover, by the workspace's setting; null
 * when it could not be read, and the server refuses what is too much. */
export interface ImportLimits {
  overture: number | null;
  osm: number | null;
}

function limitOf(config: Record<string, unknown> | null, source: keyof ImportLimits): number | null {
  const value = Object(config?.importAreaKm2)[source];
  return typeof value === "number" && value > 0 ? value : null;
}

const isBox = (value: unknown): value is Bbox => Array.isArray(value) && value.length === 4 && value.every(Number.isFinite);

/**
 * Where an import's area starts, and how large it may be: in a map its own
 * view, elsewhere around the data of the project the window was opened in,
 * else around the person's own. A map whose view shows too much for an area
 * asks for that data too, and only then. Each is read once; what cannot be
 * read is as if there were none.
 */
export function useImportStart({ initialViewport, projectId }: {
  initialViewport?: MiniViewport | null;
  projectId?: string | null;
}): { limits: ImportLimits; start: RectStart | null } {
  const [inMap] = useState(() => Boolean(initialViewport));
  const [known, setKnown] = useState<{ limits: ImportLimits; start: RectStart | null }>({ limits: { overture: null, osm: null }, start: null });
  useEffect(() => {
    let cancelled = false;
    let asked: Promise<Bbox | null> | null = null;
    const data = () => asked ??= read(`/api/imports/start-area${projectId ? `?project=${encodeURIComponent(projectId)}` : ""}`)
      .then((answer) => (isBox(answer?.area) ? answer.area : null));
    void (async () => {
      const [config, box] = await Promise.all([read("/api/config"), inMap ? null : data()]);
      if (cancelled) return;
      setKnown({
        limits: { overture: limitOf(config, "overture"), osm: limitOf(config, "osm") },
        start: inMap ? { kind: "view", otherwise: data } : box ? { kind: "data", box } : { kind: "zoom" },
      });
    })();
    return () => { cancelled = true; };
  }, [inMap, projectId]);
  return known;
}
