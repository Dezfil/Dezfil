import { createContext } from "react";
import type { SketchFeatureBody } from "./use-draw-session";

/** The drawing one dock opening makes: its first stored shape names the
 * dataset, and every later one of the same opening joins it, also when the
 * dock has closed while they waited. */
export interface Drawing {
  /** What the server holds of it; null before its first shape. */
  stored: DrawnSession | null;
}
export interface DrawnSession {
  table: string;
  /** What the next shape is sent to: once the drawing is deleted, its name is
   * free for another one, also on another map. */
  tableId: string;
  layerId: string;
  layerName: string;
  committed: { id: string; kind: string }[];
}

/** Gives the shape that begins a drawing its turn among the map's changes,
 * and what to send it with. The turn ends with the work. */
export type DrawTurn = <T>(work: (request: typeof fetch) => Promise<T>) => Promise<T>;

/** A finished shape that the server does not have yet. */
export interface UnsavedShape extends SketchFeatureBody {
  /** The name it is sent under, so that it is stored once. */
  readonly id: string;
  /** When it was drawn. */
  readonly made: number;
  readonly drawing: Drawing;
  /** Why the server refused it; it waits for the person then. */
  readonly refused?: string;
  /** The person has it sent again. */
  readonly trying?: boolean;
}

/**
 * The shapes drawn on one map that are not stored. They outlive the editor:
 * a map that somebody else has changed takes no first shape until it was
 * loaded anew, and the shape is still there afterwards.
 */
export class UnsavedShapes {
  private shapes: readonly UnsavedShape[] = [];
  private watching = new Set<() => void>();
  subscribe = (told: () => void): (() => void) => {
    this.watching.add(told);
    return () => { this.watching.delete(told); };
  };
  all = (): readonly UnsavedShape[] => this.shapes;
  /** Those the server refused. */
  refused = (): readonly UnsavedShape[] => this.shapes.filter(({ refused }) => refused !== undefined);
  has = (shape: UnsavedShape): boolean => this.shapes.some(({ id }) => id === shape.id);
  add(shape: UnsavedShape): void {
    this.set([...this.shapes, shape]);
  }
  /** Stored, or let go by the person. */
  drop(...gone: readonly UnsavedShape[]): void {
    this.set(this.shapes.filter(({ id }) => !gone.some((shape) => shape.id === id)));
  }
  refuse(shape: UnsavedShape, why: string): void {
    this.set(this.shapes.map((held) => (held.id === shape.id ? { ...held, refused: why, trying: false } : held)));
  }
  /** Those the server refused and that are not on their way again; now they
   * are. */
  again(): readonly UnsavedShape[] {
    const next = this.refused().filter(({ trying }) => !trying);
    if (next.length) this.set(this.shapes.map((held) => (next.includes(held) ? { ...held, trying: true } : held)));
    return next;
  }
  private set(shapes: readonly UnsavedShape[]): void {
    this.shapes = shapes;
    for (const told of this.watching) told();
  }
}

/** Where the page around the editor keeps them; null keeps them with the
 * editor alone. */
export const UnsavedShapesContext = createContext<UnsavedShapes | null>(null);

/** An id for a shape. A page that is served without TLS has no
 * `crypto.randomUUID`. */
export function shapeId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}
