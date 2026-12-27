import { EvaluationCancelled } from "@/lib/api/errors";
import { limits } from "@/lib/limits";
import { rowWeight } from "@/lib/query/result-budget";
import { STATEMENTS_AT_ONCE } from "@/lib/query/statement-places";

/**
 * The line in front of the drawings of published maps. Every map that is drawn
 * takes memory twice, in the engine and in this process, where its answer is
 * written: many different maps in one moment would together take more than
 * there is. So a few are drawn at once, and the others wait here in the order
 * they came.
 *
 * Published maps alone stand here. What an owner asks for goes straight to the
 * engine. It meets there every layer of the few maps that have a place, and what
 * readers choose on an open map, whose filters and tiles do not pass this line.
 */

/** How many are drawn at once: as many as could each have a layer of the
 * largest answer one may give, whose rows weigh more in the engine than its
 * text does, within the memory that the queries share. Two in any case, so
 * that one slow map does not hold up all others, and no more than the engine
 * runs statements: more would only wait in it, with their memory taken. As many
 * different slow maps as there are places do hold up the others. */
export function drawingsAtOnce(): number {
  const fit = Math.floor(limits.queryMemoryMb * 1_000_000 / rowWeight(limits.renderCapBytes));
  return Math.min(Math.max(fit, 2), STATEMENTS_AT_ONCE);
}

export interface Place {
  /** Null for who was let in at once; else it resolves with their turn, and
   * rejects for who has left the line before it. */
  turn: Promise<void> | null;
  /** Gives the place to the next, or leaves the line. */
  leave(): void;
}

/** A map's view and its numbers are drawn each by itself, so a link may have
 * more than one place, but never the last free one: that is for another map.
 * It keeps its turn meanwhile, before all who came later. */
export interface Line { stand(link: string): Place; state(): { drawing: number; waiting: number } }

interface Standing extends PromiseWithResolvers<void> { link: string }

export function createLine(atOnce: () => number): Line {
  const held = new Set<Standing>(), waiting = new Set<Standing>();
  const next = () => {
    for (const one of waiting) {
      const free = atOnce() - held.size;
      if (free <= 0) return;
      if (free === 1 && [...held].some(({ link }) => link === one.link)) continue;
      waiting.delete(one); held.add(one); one.resolve();
    }
  };
  return {
    stand(link) {
      const mine: Standing = { link, ...Promise.withResolvers<void>() };
      waiting.add(mine); next();
      return {
        turn: held.has(mine) ? null : mine.promise,
        leave() {
          if (held.delete(mine)) next();
          else if (waiting.delete(mine)) { mine.promise.catch(() => {}); mine.reject(new EvaluationCancelled()); }
        },
      };
    },
    state: () => ({ drawing: held.size, waiting: waiting.size }),
  };
}

// One memory for the whole server, so one line, whichever server bundle
// loaded this module.
const lineKey = Symbol.for("dezfil.published-drawing-line");
const lineHost = process as typeof process & { [lineKey]?: Line };
export function drawingLine(): Line {
  return lineHost[lineKey] ??= createLine(drawingsAtOnce);
}
