import type { DrawingChange, DrawingVersion } from "@/lib/sketch/version";
import type { LayerRenderData } from "./render-data";
import type { Renders } from "./render-order";
import type { SharedHistory } from "./shared-history";
import type { ReadStep } from "./draw/shape-lane";

/** The tiles from one address, and the drawings they were made from. */
interface TilesShown { url: string; drawings: readonly DrawingVersion[] }

/** What the page showed at one moment. */
export interface PageShown {
  renders: Readonly<Renders>;
  /** Per layer, the tiles that were on the map last. */
  tiles: ReadonlyMap<string, TilesShown>;
  facts: SharedHistory;
}

/** Why a layer does not show its drawing: it is still on its way, or could
 * not be drawn and nothing is on its way. */
export type NotShown = "coming" | "failed";

/** The version of a drawing that was shown, with why it is not the `newer`
 * one where older tiles are still on the map; else why none was, or null where
 * nothing tells. */
export type ShownVersion = { version: string; newer?: NotShown } | { missing: NotShown } | null;

/**
 * Which state of a drawing the page shows. Every change of a drawing gives it
 * a new version, whoever makes it and also when the same shapes come back,
 * and each layer's answer names the version it was drawn from. So an undo or
 * redo can say what the person had before them, and it does not matter in
 * which order the history and the drawings were read.
 */
export class ShownDrawings {
  /** From each version that this page changed to the one it made of it. */
  private made = new Map<string, string>();
  private tiles: ReadonlyMap<string, TilesShown> = new Map();
  /** The answers whose tiles did not all come. A new answer for the same
   * tiles has them asked for again, so it is not one of these. */
  private failed = new WeakSet<LayerRenderData>();
  private watching = new Set<() => void>();

  /** A shape was drawn, moved, deleted, undone or redone here. */
  changed({ previous, version }: DrawingChange): void {
    if (previous) this.made.set(previous, version);
  }
  /** A layer's tiles from this address are on the map. */
  tilesShown = (layerId: string, url: string, drawings: readonly DrawingVersion[] = []): void => {
    if (this.tiles.get(layerId)?.url === url) return;
    this.tiles = new Map(this.tiles).set(layerId, { url, drawings });
    this.tell();
  };
  /** Of the tiles that this answer named one has failed for good. */
  tilesFailed = (render: LayerRenderData): void => {
    this.failed.add(render);
    this.tell();
  };
  /** Tells of tiles that came or failed. Ends with what it returns. */
  watch(told: () => void): () => void {
    this.watching.add(told);
    return () => { this.watching.delete(told); };
  }
  private tell() {
    for (const told of this.watching) told();
  }
  now(renders: Readonly<Renders>, facts: SharedHistory): PageShown {
    return { renders, tiles: this.tiles, facts };
  }

  /** The version of a step's drawing that was on the page then, or what this
   * page has made of it since. */
  version(step: ReadStep, { renders, tiles, facts }: PageShown): ShownVersion {
    const { targetId, drawing } = step;
    if (!drawing) return null;
    const versionIn = (read: readonly DrawingVersion[] = []) => read.find(({ tableId }) => tableId === drawing.tableId)?.version;
    const of = (layerId: string): ShownVersion => {
      const render = renders[layerId], onMap = tiles.get(layerId);
      if (render && !render.ok) return { missing: "failed" };
      if (render && (render.mode !== "tiled" || (onMap && onMap.url === render.tiles?.url))) {
        const version = versionIn(render.drawings);
        return version ? { version: this.since(version) } : null;
      }
      // Tiles are drawn later than their answer comes, and not at all from
      // the answer that they are being made. The ones before them were seen,
      // and say enough while nobody but this page has changed the drawing.
      const before = versionIn(onMap?.drawings), why = render && this.failed.has(render) ? "failed" : "coming";
      return before ? { version: this.since(before), newer: why } : { missing: why };
    };
    const own = of(targetId), others = Object.keys(renders).filter((id) => id !== targetId).map(of), all = [own, ...others];
    const shown = all.find((found) => found && "version" in found && !found.newer) ?? all.find((found) => found && "version" in found);
    if (shown) return shown;
    if (own) return own;
    if (others.some((found) => found && "missing" in found && found.missing === "coming")) return { missing: "coming" };
    // No layer of the map draws it, so nothing more can be shown than the
    // words on the button, which came from the history.
    const read = [facts.undoTarget, facts.redoTarget].map((target) => target?.steps[0]?.drawing)
      .find((known) => known?.tableId === drawing.tableId);
    return read ? { version: this.since(read.version) } : null;
  }

  private since(version: string): string {
    for (let next = this.made.get(version); next; next = this.made.get(version)) version = next;
    return version;
  }
}
