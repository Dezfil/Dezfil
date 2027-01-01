"use client";

import { createContext, useContext, useId, useLayoutEffect, useMemo, useState, type ReactNode } from "react";
import type { Layer, MapWithLayers } from "@/lib/metadata/maps";
import type { Saver } from "../../document-states/saver";
import type { TabSpec } from "../../ui/Tabs";
import { NotSavedMark } from "../../ui/StateCard";
import { layerPart } from "../../ui/typed-parts";
import type { RailTab } from "../builder-shell-state";
import { same, type FieldChange } from "./layer-fields";
import type { MapChange } from "./map-changes";
import styles from "./marks.module.css";

/** What the marks go by; empty while nothing was refused. */
export interface UnsavedOnMap {
  changes: readonly MapChange[];
  /** Each changed layer as the server has it and as this page shows it,
   * with every setting that differs. */
  layers: ReadonlyMap<string, { before: Layer; after: Layer; fields: readonly FieldChange[] }>;
  /** Drawn shapes that a reload saves: they are kept, not lost by it. */
  shapes: number;
  /** Who saved the newer version; undefined while the server is asked. */
  saver: Saver | undefined;
  /** Whom to ask for what only the map's owner can open; null for nobody. */
  ask: string | null;
  /** What stands in the Publish panel's name field, for the losses and for
   * the panel itself, which goes with every closing; null while nobody has
   * typed there. */
  typedName: string | null;
  onTypeName: (name: string) => void;
}
export const NOTHING_UNSAVED: UnsavedOnMap = { changes: [], layers: new Map(), shapes: 0, saver: undefined, ask: null, typedName: null, onTypeName: () => {} };

const Unsaved = createContext<UnsavedOnMap>(NOTHING_UNSAVED);
export const UnsavedMapProvider = Unsaved.Provider;
export const useUnsavedMap = () => useContext(Unsaved);

const NotStored = createContext(false);
/** Whether this page holds anything that the stored map has not, half written
 * widgets and typed text too: readers get the map without it. */
export const NotStoredProvider = NotStored.Provider;
export const useNotStored = () => useContext(NotStored);

const LayerId = createContext<string | null>(null);
/** Whose settings the fields inside are. */
export function LayerFields({ layer, children }: { layer: Layer; children: ReactNode }) {
  return <LayerId.Provider value={layer.id}>{children}</LayerId.Provider>;
}

const AcceptedMap = createContext<MapWithLayers | null | undefined>(null);
/** The map as the server last answered with it. */
export const AcceptedMapProvider = AcceptedMap.Provider;
/** One of its layers as it is there; undefined where it has it no more. */
export const useAcceptedLayer = (id: string | null): Layer | undefined => useContext(AcceptedMap)?.layers.find((layer) => layer.id === id);

const SentMap = createContext<MapWithLayers | null | undefined>(null);
/**
 * The map as this page sent it last: what the server answered with, and what
 * is on its way to it. Nothing that was refused. Escape in a field that is
 * saved as it is left goes back to this, and to nothing that is only typed.
 */
export const SentMapProvider = SentMap.Provider;
export const useSentMap = () => useContext(SentMap);
export const useSentLayer = (id: string | null): Layer | undefined => useSentMap()?.layers.find((layer) => layer.id === id);
/** A setting of the layer around it as it was sent last. Undefined where
 * nobody knows, or it has none. */
export function useSentSetting<V>(path: string): V | undefined {
  const layer = useSentLayer(useContext(LayerId));
  const value = layer && at(layer, path);
  return value === NOWHERE ? undefined : (value as V | undefined);
}

/** Which part of the map a field changes that sets this of the layer around it. */
export function useLayerPart(path: string): string | undefined {
  const layerId = useContext(LayerId);
  return layerId === null ? undefined : layerPart(layerId, path);
}

/** A name that may be cut short, and its mark, which may not. */
export function WithMark({ mark, children }: { mark: ReactNode; children: ReactNode }) {
  return <span className={styles.line}>{children}{mark}</span>;
}

const Mark = () => <NotSavedMark className={styles.mark} />;

/** Beside a layer's name: something of it is not saved, or, with a tab named,
 * something that tab shows. */
export function UnsavedLayer({ id, tab }: { id: string; tab?: RailTab }) {
  const { changes } = useUnsavedMap();
  return changes.some((c) => c.layerId === id && (!tab || c.tab === tab)) ? <Mark /> : null;
}

/** Beside anything else that stands for one change: a widget, the basemap. */
export function UnsavedThing({ id }: { id: string }) {
  const { changes } = useUnsavedMap();
  return changes.some((c) => c.id === id) ? <Mark /> : null;
}

/** The tabs, each with a dot while something in it is not saved. */
export function tabsWithDots(tabs: readonly TabSpec<RailTab>[], changes: readonly Pick<MapChange, "tab">[]): TabSpec<RailTab>[] {
  return tabs.map((tab) => changes.some((c) => c.tab === tab.value)
    ? { ...tab, name: `${tab.label}, unsaved changes`, label: <>{tab.label}<span className={styles.dot} data-unsaved-dot /></> } : tab);
}

type Paths = readonly string[];
const NOWHERE: unique symbol = Symbol();
/** The value at a path, or NOWHERE where what should hold it is missing. */
function at(layer: Layer, path: string): unknown {
  let value: unknown = layer;
  for (const key of path.split(".")) {
    if (!value || typeof value !== "object") return NOWHERE;
    value = (value as Record<string, unknown>)[key];
  }
  return value;
}
/** Whether a setting differs. A path that ends in "?" asks only whether it is
 * there at all, for the switch or the list that adds it. */
function differs(before: Layer, after: Layer, path: string): boolean {
  if (path.startsWith("viz.") && before.viz.type !== after.viz.type) return false;
  if (path.endsWith("?")) {
    const there = (layer: Layer) => { const value = at(layer, path.slice(0, -1)); return value !== undefined && value !== null && value !== NOWHERE; };
    return there(before) !== there(after);
  }
  const was = at(before, path), is = at(after, path);
  return was !== NOWHERE && is !== NOWHERE && !same(was, is);
}

/** Which marks a section shows inside, so its heading knows what is left. */
const Section = createContext<((id: string, paths: Paths | null) => void) | null>(null);

/** Under a setting's label, while that setting is not saved. */
export function UnsavedField({ field }: { field?: string | Paths }) {
  const id = useId();
  const layer = useContext(LayerId), said = useContext(Section);
  const change = useUnsavedMap().layers.get(layer ?? "");
  const paths: Paths = field === undefined ? [] : typeof field === "string" ? [field] : field;
  const marked = change ? paths.filter((path) => differs(change.before, change.after, path)) : [];
  const key = marked.join("\n");
  useLayoutEffect(() => {
    if (!said || !key) return;
    said(id, key.split("\n").map((path) => path.replace("?", "")));
    return () => said(id, null);
  }, [said, id, key]);
  return marked.length ? <span className={styles.under}><NotSavedMark /></span> : null;
}

const within = (path: string, of: string) => path === of || path.startsWith(`${of}.`);

/** A section of the panel: its heading carries the mark for whatever in it
 * changed and has no mark in sight, the section folded over it included. */
export function useSectionMark(layerId: string, owns: Paths = []): { mark: ReactNode; inside: (children: ReactNode) => ReactNode } {
  const change = useUnsavedMap().layers.get(layerId);
  const [shown, setShown] = useState<ReadonlyMap<string, Paths>>(new Map());
  const said = useMemo(() => (id: string, paths: Paths | null) => setShown((now) => {
    const next = new Map(now);
    if (paths) next.set(id, paths); else next.delete(id);
    return next;
  }), []);
  const marked = [...shown.values()].flat();
  const left = change?.fields.some(({ path }) => owns.some((of) => within(path, of)) && !marked.some((m) => within(path, m) || within(m, path)));
  return { mark: left ? <Mark /> : null, inside: (children) => <Section.Provider value={said}>{children}</Section.Provider> };
}
