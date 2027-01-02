import type { Layer, MapWithLayers } from "@/lib/metadata/maps";
import { savesData } from "./at-rest";
import { onPrivateReset, privateStateOpen } from "./auth/private-state";
import { fetchLayerRender, type LayerRenderData } from "./builder/render-data";
import { loadMapCode } from "./map/map-code";
import { loadReader, type ReaderData } from "./reader/load-reader";

/**
 * A template's map that is read before it is opened: somebody points at the
 * template, or has the words of Make a copy in front of them. The page that
 * then opens takes the same reading, and asks for nothing twice.
 *
 * One map at a time. Another one that is wanted ends the reading of a map
 * nobody has opened. What was read stays for a minute after it was last
 * wanted, in this page's memory alone, and goes when the account does.
 *
 * Only for a template's map, which never changes under its id: what was read a
 * minute ago is what would be read now. A layer that failed is the exception,
 * and a reading with one stays for nobody but those who show it.
 */

/** How long a reading stays once nobody holds it. */
export const AHEAD_MS = 60_000;

interface Reading {
  readonly mapId: string;
  readonly data: Promise<ReaderData>;
  readonly stop: AbortController;
  /** The same once it is there. */
  here: ReaderData | null;
  /** How many show it or wait to. */
  holders: number;
  timer: ReturnType<typeof setTimeout> | null;
}
let ahead: Reading | null = null;
/** The copy that opens next, and the template's reading it opens with. */
let landing: { readonly copyId: string; readonly held: HeldReading } | null = null;

onPrivateReset(forgetReadings);

/** A reading in use. Whoever holds it lets go of it. */
export interface HeldReading {
  readonly data: Promise<ReaderData>;
  /** The same once it is there. */
  readonly here: () => ReaderData | null;
  readonly release: () => void;
  /** Held once more, for somebody who goes on with it. */
  readonly again: () => HeldReading;
}

function begin(mapId: string): Reading {
  drop();
  const stop = new AbortController();
  const reading: Reading = { mapId, data: loadReader(mapId, { signal: stop.signal }), stop, here: null, holders: 0, timer: null };
  ahead = reading;
  reading.data.then((data) => {
    reading.here = data;
    return data.answers.all().then(() => { if (reading.holders === 0 && hasFailed(reading)) forget(reading); });
  }).catch(() => forget(reading));
  return reading;
}

const hasFailed = ({ here }: Reading): boolean => here !== null && Object.values(here.answers.here).some((render) => !render.ok);

/** The next to want this map asks for it anew. */
function forget(reading: Reading): void {
  if (ahead === reading) drop();
}

/** Lets go of the one kept. Nobody waits for it any more, unless it is held. */
function drop(): void {
  const reading = ahead;
  ahead = null;
  if (!reading) return;
  if (reading.timer) clearTimeout(reading.timer);
  if (reading.holders === 0) reading.stop.abort();
}

function keepAWhile(reading: Reading): void {
  if (reading.timer) clearTimeout(reading.timer);
  reading.timer = reading.holders > 0 ? null : setTimeout(() => forget(reading), AHEAD_MS);
}

function hold(reading: Reading): HeldReading {
  reading.holders += 1;
  keepAWhile(reading);
  let held = true;
  return {
    data: reading.data,
    here: () => reading.here,
    again: () => hold(reading),
    release: () => {
      if (!held) return;
      held = false;
      reading.holders -= 1;
      if (reading.holders > 0) return;
      if (ahead !== reading) reading.stop.abort();
      else if (hasFailed(reading)) forget(reading);
      else keepAWhile(reading);
    },
  };
}

/** Somebody is about to open this map. Nothing where they save data. */
export function readAhead(mapId: string): void {
  if (savesData() || !privateStateOpen()) return;
  void loadMapCode();
  keepAWhile(ahead?.mapId === mapId ? ahead : begin(mapId));
}

/** What was begun for this map is not wanted after all. */
export function callOffAhead(mapId: string): void {
  if (ahead?.mapId === mapId && ahead.holders === 0) drop();
}

/** The map for a page that shows it: as it was begun, or asked for now. */
export function openReading(mapId: string): HeldReading {
  void loadMapCode();
  return hold(ahead?.mapId === mapId ? ahead : begin(mapId));
}

/** The map for whoever may make a copy of it: as it was begun, or begun now;
 * nothing where the person saves data and it was not. */
export function readingForCopy(mapId: string): HeldReading | null {
  readAhead(mapId);
  return ahead?.mapId === mapId ? hold(ahead) : null;
}

/** The copy that was just made opens next, with what this reading brings. */
export function opensWith(copyId: string, reading: HeldReading): void {
  landing?.held.release();
  const next = { copyId, held: reading.again() };
  landing = next;
  setTimeout(() => {
    if (landing !== next) return;
    landing = null;
    next.held.release();
  }, AHEAD_MS);
}

/** Answers for a map's layers by their ids, there or on their way. */
export type LayerSeeds = Readonly<Record<string, LayerRenderData | Promise<LayerRenderData>>>;

/**
 * The template's answers for a copy that opens, once and for its first load.
 * A copy has the template's layers in the template's order, under ids of its
 * own: they answer for one another by their place, and only while every one of
 * them is as it was copied.
 */
export function seedsForCopy(copy: MapWithLayers): LayerSeeds | undefined {
  if (landing?.copyId !== copy.id) return undefined;
  const { held } = landing;
  landing = null;
  const from = held.here();
  if (!from || copy.updatedAt !== copy.createdAt || from.map.layers.length !== copy.layers.length || !copy.layers.every((layer, i) => isCopied(layer, from.map.layers[i]))) {
    held.release();
    return undefined;
  }
  void from.answers.all().finally(held.release);
  return Object.fromEntries(copy.layers.map((layer, i) => [layer.id, seed(layer.id, from.answers.of(from.map.layers[i].id))]));
}

/** Whether a layer of the copy still draws what the template's does. Its SQL
 * may name its tables otherwise, so that it was never saved again says it. */
const isCopied = (layer: Layer, of: Layer): boolean =>
  layer.name === of.name && layer.updatedAt === layer.createdAt &&
  JSON.stringify([layer.viz, layer.filters]) === JSON.stringify([of.viz, of.filters]);

/** The template layer's answer as the copy's own. Tiles are served under a
 * layer's address, and a failure may be the template's alone: for those the
 * copy's layer is asked. */
async function seed(layerId: string, answer: Promise<LayerRenderData> | undefined): Promise<LayerRenderData> {
  const render = await answer;
  return render?.ok && render.mode === "inline" ? { ...render, layerId } : fetchLayerRender(layerId);
}

/** Everything read ahead goes, and what is on its way ends. */
export function forgetReadings(): void {
  landing?.held.release();
  landing = null;
  drop();
}
