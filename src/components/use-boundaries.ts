import { useCallback, useEffect, useState } from "react";
import type { Bbox } from "@/lib/bbox";

/**
 * The boundaries an Overture import can be asked for, and their boxes. A
 * boundary can move between two releases, and the server measures the one of
 * the release it is asked for: a box counts for the release it was read from,
 * and is read again for another. Until then there is none, and the server
 * decides what is too big.
 */
export interface CountryEntry {
  code: string;
  name: string;
  bbox?: Bbox;
}

/** The countries. After another release is chosen the list stays for its
 * names; `box` answers nothing until the new one is there. */
export function useCountries(release: string) {
  const [read, setRead] = useState<{ release: string; countries: CountryEntry[] } | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(1);
  // No release yet means the latest, which the answer names.
  const current = read !== null && (release === "" || read.release === release);
  useEffect(() => {
    if (current) return;
    let cancelled = false;
    (async () => {
      try {
        const response = await fetch(`/api/imports/overture/divisions/countries?release=${release}`);
        if (!response.ok) throw new Error();
        const body = (await response.json()) as { release?: string; countries: CountryEntry[] };
        if (cancelled) return;
        setRead({ release: release || (body.release ?? ""), countries: body.countries });
        setFailed(false);
      } catch {
        if (!cancelled) setFailed(true);
      }
    })();
    return () => { cancelled = true; };
  }, [current, release, attempt]);
  const countries = read?.countries ?? null;
  return {
    countries,
    /** There is no list at all, not even an older one. */
    failed: failed && countries === null,
    retry: () => { setFailed(false); setAttempt((n) => n + 1); },
    box: (code: string): Bbox | null => (current && countries?.find((one) => one.code === code)?.bbox) || null,
  };
}

export interface ChosenCity {
  id: string;
  label: string;
  bbox?: Bbox;
  /** The release its box is from. */
  release: string;
}

/** The chosen city. Another release is searched for its name, and the same
 * place in it gives the box. */
export function useCity(country: string, release: string) {
  const [city, setCity] = useState<ChosenCity | null>(null);
  const current = city?.release === release;
  const id = city?.id, label = city?.label;
  useEffect(() => {
    if (id === undefined || label === undefined || current) return;
    let cancelled = false;
    (async () => {
      try {
        const response = await fetch(`/api/imports/overture/divisions/search?country=${country}&q=${encodeURIComponent(label)}&release=${release}`);
        if (!response.ok) return;
        const { matches } = (await response.json()) as { matches: { id: string; bbox?: Bbox }[] };
        if (!cancelled) setCity({ id, label, bbox: matches.find((one) => one.id === id)?.bbox, release });
      } catch {
        /* Its size stays unknown, and the server decides */
      }
    })();
    return () => { cancelled = true; };
  }, [id, label, current, country, release]);
  const choose = useCallback((one: Omit<ChosenCity, "release"> | null) => setCity(one && { ...one, release }), [release]);
  return { city, choose, box: (current && city?.bbox) || null };
}
