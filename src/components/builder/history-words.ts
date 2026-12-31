import { isDeletedActor, type AccountActor } from "@/lib/account-actor";
import type { HistoryTarget } from "@/lib/history-targets";
import { firstName } from "../sharing/people";

/**
 * What the hints on Undo and Redo say: one sentence that names whose change
 * goes, and what it was a change to.
 */

export type HistoryDirection = "undo" | "redo";

/** Why nothing on this page can be undone or redone, whatever the next step
 * is: a save was refused because the server has a newer version, or the
 * person can no longer edit the map. */
export type HistoryOff =
  /** `saver` is the first name of who saved it, null when it cannot be told. */
  | { kind: "stale"; saver: string | null }
  /** The newer version is the reader's own, from another window. */
  | { kind: "stale-own" }
  /** A layer is not on the map any more, or something else a change needed is
   * not there: said in the words of the map's card. */
  | { kind: "missing"; said: string }
  /** The person may no longer edit the map, or it is not there for them. */
  | { kind: "ended"; said: string };

type Steps = HistoryTarget["steps"];
type Whose = "own" | "deleted" | "unknown" | { name: string };

const WORD = { undo: "Undo", redo: "Redo" } as const;

function whose(author: AccountActor | null, me: string | null): Whose {
  if (!author) return "unknown";
  if (isDeletedActor(author)) return "deleted";
  return author.sqlName === me ? "own" : { name: firstName(author.name) };
}

/** What the steps changed, each thing once. A layer put on or taken off
 * brings changes of the map's with it, its widgets' and its place in the
 * legend's, which are that same act; alone, it is named for the act. */
function things(steps: Steps): { names: string[]; map: boolean; op: Steps[number]["op"] } {
  const layers = new Map<string, { name: string; op: Steps[number]["op"] }>();
  for (const step of steps) {
    if (step.scope !== "layer") continue;
    const known = layers.get(step.targetId)?.op ?? "update";
    layers.set(step.targetId, { name: step.name, op: step.op === "update" ? known : step.op });
  }
  const names = [...layers.values()].map((layer) => layer.name);
  const map = steps.some((step) => step.scope === "map" && !step.follows);
  const [only] = layers.values();
  if (layers.size === 1 && !map && only.op !== "update") return { names, map, op: only.op };
  return { names, map, op: "update" };
}

/** The things in words: two by name, from three on their number. */
function listed(names: string[], map: boolean): string {
  const all = names.length + (map ? 1 : 0) > 2 ? [`${names.length} layers`] : [...names];
  if (map) all.push("this map");
  return all.join(" and ");
}

/** What was done to a drawn shape. */
const SHAPE_ACT = { add: "drawing a shape in", delete: "deleting a shape in", update: "moving a corner in" } as const;

/** What pressing takes back or does again, after the verb: "Jonas’s change
 * to Collisions", "adding Lane gaps", "drawing a shape in Sketch". Empty when
 * no step is known. */
export function changeWords(steps: Steps, me: string | null): string {
  if (steps.length === 0) return "";
  const who = whose(steps[0].author, me), { names, map, op } = things(steps);
  const acted = (act: string) => who === "own" || who === "unknown" ? act
    : `${who === "deleted" ? "a deleted account" : who.name} ${act}`;
  // A shape's step stands alone, whoever drew it and in whatever turn.
  if (steps[0].scope === "shape") return acted(`${SHAPE_ACT[steps[0].op]} ${steps[0].name}`);
  if (op !== "update") return acted(`${op === "add" ? "adding" : "removing"} ${names[0]}`);
  const many = names.length + (map ? 1 : 0) > 1, to = `to ${listed(names, map)}`;
  if (who === "own") return `your ${many ? "changes" : "change"} ${to}`;
  if (typeof who === "object") return `${who.name}’s ${many ? "changes" : "change"} ${to}`;
  return `${many ? "changes" : "a change"} ${to}${who === "deleted" ? " by a deleted account" : ""}`;
}

/** A sentence of the server's as the end of one of ours: its first word is
 * small unless it is a name, and its quotes are the page's. */
function clause(sentence: string): string {
  return sentence
    .replace(/"([^"]*)"/g, "“$1”")
    .replace(/^(An?|The|This|That|These|It|Its|Only|You|Your|Nobody|No|One|Every|Something)\b/, (word) => word.toLowerCase());
}

/** The hint of a step that cannot be taken: that first, then the reason. */
export function blockedWords(direction: HistoryDirection, target: HistoryTarget, me: string | null): string {
  const change = changeWords(target.steps, me);
  return `Can’t ${direction}${change ? ` ${change}` : ""}${target.reason ? `: ${clause(target.reason)}` : "."}`;
}

/** The hint while nothing on the page can be undone or redone. */
export function offWords(direction: HistoryDirection, off: HistoryOff): string {
  const word = WORD[direction];
  if (off.kind === "ended") return `${word} is off: ${clause(off.said)}.`;
  if (off.kind === "missing") return `${word} is off until you reload: ${clause(off.said)}.`;
  const saved = off.kind === "stale-own" ? "you saved a newer version somewhere else"
    : off.saver ? `${off.saver} saved a newer version` : "a newer version was saved";
  return `${word} is off until you reload: ${saved}.`;
}

/** The hint of a step that can be taken, or the bare word while what it would
 * do is not read yet. */
export function stepWords(direction: HistoryDirection, target: HistoryTarget | undefined, me: string | null): string {
  const change = target ? changeWords(target.steps, me) : "";
  return change ? `${WORD[direction]} ${change}` : WORD[direction];
}

/** What became of a press that took nothing. */
export const nothing = (direction: HistoryDirection) => `Nothing was ${direction === "undo" ? "undone" : "redone"}`;

/** Said when the next step was not the one the person could see, while the
 * map is read again. */
export function nothingMoved(direction: HistoryDirection): string {
  return `${nothing(direction)}, because the map had a newer change.`;
}

/** The same once it was read, with what a next press would do: `target` is
 * the step that comes next now. */
export function nextAfterMove(direction: HistoryDirection, target: HistoryTarget | null | undefined, me: string | null): string {
  const next = !target ? `There is nothing left to ${direction}.`
    : target.eligible ? `Press ${WORD[direction]} again to go on.` : blockedWords(direction, target, me);
  return `${nothingMoved(direction)} The map shows it now. ${next}`;
}

/** Said when the next step is a shape's and its drawing is not on the map yet,
 * as while the tiles of a large one are being made. */
export function drawingAwaited(direction: HistoryDirection): string {
  return `${nothing(direction)}, because the drawing is still being prepared. Press ${WORD[direction]} again once the map shows it.`;
}

/** Said when the layer of its drawing failed, or a tile of it. A press has the
 * page draw it once more: this one did, or the next one will. */
export function drawingMissing(direction: HistoryDirection, layer: string, tried: "now" | "next"): string {
  const again = tried === "now" ? `The map tries again now. Press ${WORD[direction]} again once it shows the drawing.`
    : `Press ${WORD[direction]} again and the map tries once more.`;
  return `${nothing(direction)}, because “${layer}” could not be drawn. ${again}`;
}
