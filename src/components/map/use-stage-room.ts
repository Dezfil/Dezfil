"use client";

import { createContext, useContext, useLayoutEffect, type RefCallback } from "react";
import type { Corner } from "@/lib/corners";
import { letGo } from "./legend-fit";
import { FULL_STRIP, HEADS, NOTES, placeParts, STRIP, type PartName, type Size, type StagePage, type StageParts, type StagePlaces, type Stretch } from "./stage-room";

/**
 * Measures the parts that stand over a map and puts each where `placeParts`
 * says. A part takes part by holding its place with a ref; nobody hands a
 * neighbour's size to anybody. The places go onto the elements themselves and
 * never through React: a window that is being pulled places the parts at every
 * frame, and the map under them must not be drawn again for that.
 *
 * What a stylesheet says of a part is where it stands before that, and where
 * nothing is measured: on a phone, which has an arrangement of its own.
 */

/** What only the page knows. */
export interface StageGiven {
  page: StagePage;
  corner: Corner;
  /** The builder's status line is on. */
  pill: boolean;
  /** Helper panes, and whether they lie over the map instead of beside it. In
   * full screen every open pane does. */
  panes?: { left: boolean; right: boolean; over: boolean };
  /** Where the page's own head and panel float over a full-screen map. */
  fullScreen?: () => { left: number; top: number };
  /** The size the stage comes to rest at. It glides there, and its parts go to
   * their last places at once and glide with it. Without this, the size it has. */
  size?: () => Size;
}

/** A pane over the map, and the daylight beside it. */
const PANE = 342 + 12;
/** From a full-screen map's side to a pane, and to the middle's end. */
const GUTTER = 14;
/** The lines at the map's head, where nothing is in their way. */
const HEAD_TOP = { preview: 16, basemap: 12 } as const;
/** Those at its foot, likewise. The last stands over a timeline, or where one
 * of the usual height would end. */
const NOTE_FOOT = { shape: 52, hint: 56 } as const;
const OVER_STRIP = 70;

/** Between the coordinates and the credit behind them. */
const CREDIT_GAP = 6;
/** From the end of the cards at the top left to where they are cut off when they
 * scroll: the lower margin of the builder's `.stateCards` and of the reader's
 * `.states`, turned round. */
const UNDER_CARDS = 10;

type Held = "stage" | PartName;
type Styles = Partial<Record<"left" | "right" | "top" | "bottom" | "maxWidth" | "maxHeight" | "minWidth" | "marginInline", string>>;

export interface StageRoom {
  /** Holds a part's place: the ref of its element. */
  hold(part: Held): RefCallback<HTMLElement>;
  /** The page's own facts; null where it places its parts itself. */
  give(given: StageGiven | null): void;
  /** Hears when the parts have been placed. */
  onPlaced(heard: () => void): () => void;
  /** Whether the stage is on its way to another size or place. */
  moving(): boolean;
}

const px = (value: number) => `${Math.round(value * 100) / 100}px`;
/** A stretch of the stage with the part in its middle or at one of its ends. */
const stretched = ({ start, end, align }: Stretch): Styles => ({
  left: px(start), right: px(end), marginInline: align === "center" ? "auto" : align === "end" ? "auto 0px" : "0px auto",
});

export function createStageRoom(): StageRoom {
  const parts = new Map<Held, HTMLElement>();
  const refs = new Map<Held, RefCallback<HTMLElement>>();
  const written = new Map<HTMLElement, Styles>();
  const heard = new Set<() => void>();
  let given: StageGiven | null = null;
  let frame = 0;
  /** The facts the parts were last placed by; empty once a part came or went. */
  let placed = "";

  const moving = () => (parts.get("stage")?.getAnimations?.().length ?? 0) > 0;

  /** On the way to a size it has said, all have their last places already, and
   * measuring them again would stop their glide: they wait for its arrival. */
  function queue() {
    if (!frame && given && parts.get("stage")?.offsetWidth) frame = requestAnimationFrame(() => { frame = 0; if (!given?.size || !moving()) place(); });
  }

  /** Only what differs is written. What an element gets first comes without
   * the glide of its later moves: it has not stood anywhere else yet. */
  function write(el: HTMLElement | undefined, styles: Styles) {
    if (!el) return;
    const before = written.get(el);
    const changed = (Object.keys({ ...before, ...styles }) as (keyof Styles)[]).filter((key) => before?.[key] !== styles[key]);
    if (changed.length === 0) return;
    const glide = el.style.transition;
    if (!before) el.style.transition = "none";
    for (const key of changed) el.style[key] = styles[key] ?? "";
    if (!before) { void el.offsetWidth; el.style.transition = glide; }
    written.set(el, styles);
  }
  function mark(el: HTMLElement | null | undefined, name: string, value: string | null) {
    if (!el || el.getAttribute(name) === value) return;
    if (value === null) el.removeAttribute(name);
    else el.setAttribute(name, value);
  }

  /** To the fraction: a line of words is seldom a whole number high, and what
   * stands on it is to stand as it would in one column with it. */
  const sizeOf = (part: Held): Size | null => {
    const box = parts.get(part)?.getBoundingClientRect();
    return box && box.width > 0 && box.height > 0 ? { width: box.width, height: box.height } : null;
  };
  /** A part of words as wide as they are, and as high as it is now where its
   * room breaks them. */
  function wordsOf(part: Held): Size | null {
    const now = sizeOf(part), el = parts.get(part);
    if (!now || !el) return null;
    const { width, maxWidth } = el.style;
    Object.assign(el.style, { width: "max-content", maxWidth: "" });
    const whole = sizeOf(part)!;
    Object.assign(el.style, { width, maxWidth });
    return now.width < whole.width - 1 ? { width: whole.width, height: now.height } : whole;
  }

  /** The legend with nothing holding it, and at the width of the widgets'
   * column. */
  function legendSize(panel: HTMLElement, column: number | null): StageParts["legend"] {
    const size = letGo(panel, () => {
      const own = { width: panel.offsetWidth, height: panel.offsetHeight };
      if (column !== null) panel.style.minWidth = px(column);
      return { ...own, inCards: panel.offsetHeight };
    });
    return size.width > 0 ? size : null;
  }

  /** What a reader's page says, and the whole of it where that scrolls. */
  function readerSaid(): Size | null {
    const now = sizeOf("states"), box = parts.get("states")?.children[0];
    return now && box ? { ...now, height: now.height + box.scrollHeight - box.clientHeight } : now;
  }

  /** The credit with the room of the coordinates, which join it while the
   * pointer is over a published map: it stands from the start where it has room
   * for both, and does not leave its place under the reader's hand. */
  function creditSize(): Size | null {
    const now = sizeOf("credit"), el = parts.get("credit");
    const most = el?.querySelector("[data-cursor-room]")?.getBoundingClientRect().width;
    if (!now || !most) return now;
    const shown = el?.querySelector("[data-cursor-readout]")?.getBoundingClientRect().width;
    return { ...now, width: now.width + most - (shown ?? -CREDIT_GAP) };
  }

  function measure(facts: StageGiven, stage: HTMLElement): StageParts {
    const full = facts.fullScreen?.() ?? null;
    const edges = { left: full?.left ?? 16, top: full?.top ?? 16, right: 16 };
    const { panes } = facts;
    const covered = {
      left: panes?.left && panes.over ? (full?.left ?? 0) + PANE : undefined,
      right: panes?.right && (panes.over || full) ? PANE + (full ? GUTTER : 0) : undefined,
    };
    const rail = parts.get("cards");
    const cards = rail ? { width: rail.offsetWidth, height: rail.querySelector<HTMLElement>("[data-widget-stack]")?.offsetHeight ?? rail.scrollHeight } : null;
    const panel = panelIn(parts.get("legend"));
    const strip = wordsOf("strip");
    const { width, height } = facts.size?.() ?? { width: stage.offsetWidth, height: stage.offsetHeight };
    return {
      page: facts.page, stage: { width, height }, edges, covered, corner: facts.corner, pill: facts.pill,
      middle: full ? (full.left + width - (covered.right ?? GUTTER)) / 2 : width / 2,
      buttons: parts.get("buttons")?.children[0]?.children.length ?? 0,
      heading: sizeOf("heading"),
      legend: panel && legendSize(panel, cards && cards.width),
      cards,
      strip,
      credit: creditSize(),
      draw: wordsOf("draw"),
      states: facts.page === "builder" ? saidSize(parts.get("states")) : readerSaid(),
      heads: lines(HEADS, (name) => ({ top: HEAD_TOP[name] + edges.top - 16 })),
      notes: lines(NOTES, (name) => ({ foot: name === "settle" ? (facts.page === "published" ? 160 : (strip?.height ?? STRIP) + OVER_STRIP) : NOTE_FOOT[name] })),
    };
  }
  function lines<Name extends PartName, At>(names: readonly Name[], at: (name: Name) => At): Partial<Record<Name, Size & At>> {
    const out: Partial<Record<Name, Size & At>> = {};
    for (const name of names) {
      const size = wordsOf(name);
      if (size) out[name] = { ...size, ...at(name) };
    }
    return out;
  }

  function place() {
    const stage = parts.get("stage");
    if (!given || !stage?.offsetWidth) return;
    placed = factsOf(given);
    const measured = measure(given, stage);
    hand(placeParts(measured), measured, stage);
    for (const hear of heard) hear();
  }

  function hand(places: StagePlaces, measured: StageParts, stage: HTMLElement) {
    const { legend, boxes } = places;
    const buttons = parts.get("buttons");
    const rows = places.rows < measured.buttons ? String(places.rows) : null;
    mark(buttons, "data-button-rows", rows);
    if (rows) buttons?.style.setProperty("--button-rows", rows);
    // The bar inside names its own width, so the room has to be said as a width
    // too: in pixels, for a stage on its way has not its last width yet.
    const across = ({ start, end }: Pick<Stretch, "start" | "end">) => measured.stage.width - start - end;
    if (places.strip) write(parts.get("strip"), { ...stretched(places.strip), bottom: px(places.strip.foot), maxWidth: px(Math.min(FULL_STRIP, across(places.strip))) });
    // The status line stands under a timeline beside the widgets, and beside a pane.
    const line = (measured.cards && places.strip) || measured.covered?.right || measured.covered?.left ? places.lane : null;
    stage.style.setProperty("--pill-center", line ? px(line.start + across(line) / 2) : "");
    stage.style.setProperty("--pill-width", line ? px(across(line)) : "");
    const corner = parts.get("legend"), panel = panelIn(corner);
    if (legend && panel) {
      write(corner, {
        left: legend.side === "left" ? px(legend.across) : "auto", right: legend.side === "right" ? px(legend.across) : "auto",
        top: legend.edge === "top" ? px(legend.along) : "auto", bottom: legend.edge === "bottom" ? px(legend.along) : "auto",
      });
      mark(corner, "data-in-cards", legend.inCards ? "" : null);
      const high = boxes.legend!.bottom - boxes.legend!.top;
      const { width, height, inCards = height } = measured.legend!;
      const narrow = legend.width < width;
      const scrolls = narrow || high < (legend.inCards ? inCards : height) - 0.5;
      write(panel, { ...(legend.inCards ? { minWidth: px(legend.width) } : narrow ? { maxWidth: px(legend.width) } : {}), ...(scrolls ? { maxHeight: px(high) } : {}) });
      mark(panel, "data-scrolls", scrolls ? "" : null);
    }
    if (places.cards) write(parts.get("cards"), { top: px(places.cards.top), maxHeight: `calc(100% - ${px(places.cards.top + places.cards.foot)})` });
    write(parts.get("credit"), { bottom: px(places.credit.foot) });
    write(parts.get("heading"), { maxWidth: `calc(100vw - ${px(measured.edges.left + places.heading.end)})`, maxHeight: px(places.heading.most) });
    if (places.draw) write(parts.get("draw"), { ...stretched(places.draw), top: px(measured.edges.top) });
    const { states } = places;
    // Its cards scroll where they have too little room.
    const scrolls = (measured.states?.height ?? 0) > states.most;
    const within = scrolls ? { maxHeight: px(states.most - UNDER_CARDS) } : {};
    if (measured.page === "builder") write(parts.get("states"), { left: px(states.start), right: px(states.end), top: px(states.top), ...within });
    else if (measured.page === "reader") { write(parts.get("states"), within); mark(parts.get("states"), "data-scrolls", scrolls ? "" : null); }
    for (const name of HEADS) {
      const at = places.heads[name], el = parts.get(name);
      if (!at || !el) continue;
      if (name !== "basemap") { write(el, { ...stretched(at), top: px(at.top) }); continue; }
      // The map's own line stands on the map, which may reach under the page.
      const box = boxes.basemap!, on = stage.getBoundingClientRect(), from = el.offsetParent?.getBoundingClientRect() ?? on;
      write(el, { left: px((box.left + box.right) / 2 + on.left - from.left), top: px(at.top + on.top - from.top), maxWidth: px(measured.stage.width - at.start - at.end) });
    }
    for (const name of NOTES) { const at = places.notes[name]; if (at) write(parts.get(name), { ...stretched(at), bottom: px(at.foot) }); }
  }

  /** Everything back to its stylesheet. */
  function rest() {
    for (const [el, styles] of written) for (const key of Object.keys(styles) as (keyof Styles)[]) el.style[key] = "";
    written.clear();
    placed = "";
    mark(parts.get("buttons"), "data-button-rows", null);
    for (const el of [panelIn(parts.get("legend")), parts.get("states")]) mark(el, "data-scrolls", null);
    for (const name of ["--pill-center", "--pill-width"]) parts.get("stage")?.style.removeProperty(name);
  }

  return {
    hold(part) {
      const ready = refs.get(part);
      if (ready) return ready;
      const ref: RefCallback<HTMLElement> = (el) => {
        if (!el) return;
        // The widgets scroll in their column, and what the builder says stands
        // in a corner as wide as its room: neither tells by its own size.
        const watched = [el, ...(part === "cards" ? el.querySelectorAll("[data-widget-stack]") : part === "states" ? el.children : [])];
        parts.set(part, el);
        placed = "";
        const sizes = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(queue);
        for (const one of watched) sizes?.observe(one);
        // A stage that only moves reports no size: its arrival is told as well.
        const arrived = ({ target }: Event) => { if (part === "stage" && target === el) queue(); };
        el.addEventListener("transitionend", arrived);
        queue();
        return () => {
          sizes?.disconnect();
          el.removeEventListener("transitionend", arrived);
          written.delete(el);
          if (parts.get(part) === el) parts.delete(part);
          placed = "";
          queue();
        };
      };
      refs.set(part, ref);
      return ref;
    },
    give(next) {
      const before = given;
      given = next;
      // A map that is turned draws its page at every frame, with the same facts.
      if (next) { if (factsOf(next) !== placed) place(); }
      else if (before) rest();
    },
    onPlaced(hear) {
      heard.add(hear);
      return () => { heard.delete(hear); };
    },
    moving,
  };
}

/** All the page gives, as one line of text. */
const factsOf = ({ fullScreen, size, ...facts }: StageGiven) => JSON.stringify({ ...facts, full: fullScreen?.(), size: size?.() });

const panelIn = (corner: HTMLElement | undefined) => corner?.querySelector<HTMLElement>("[data-map-legend]") ?? null;

/** What was not saved, or needs an answer, stays until it has one. */
const STAYS = "[data-state-card], [data-save-status][data-on][data-tone]";

/** The builder's corner is as wide as its room: what it says is the size, and
 * the whole of it where the cards scroll. */
function saidSize(corner: HTMLElement | undefined): StageParts["states"] {
  const said = [...(corner?.querySelectorAll("[data-save-status-chip][data-on], [data-state-card]") ?? [])];
  if (!corner || said.length === 0) return null;
  const from = corner.getBoundingClientRect();
  const stack = corner.querySelector("[data-state-card]")?.parentElement;
  const boxes = said.map((one) => {
    const { width, bottom } = one.getBoundingClientRect();
    const hidden = !stack ? 0 : one.parentElement === stack ? stack.scrollTop : stack.scrollHeight - stack.clientHeight;
    return { width, end: bottom + hidden };
  });
  return {
    width: Math.max(...boxes.map(({ width }) => width)), height: Math.max(...boxes.map(({ end }) => end)) - from.top,
    passing: corner.querySelector(STAYS) === null, card: stack !== undefined && stack !== null,
  };
}

const noPlace = () => {};
const nobody: StageRoom = { hold: () => noPlace, give: () => {}, onPlaced: () => () => {}, moving: () => false };
/** The room of the stage around a part. Outside of one, in a preview or in a
 * picture, a part stands where its stylesheet puts it. */
export const StageRoomContext = createContext<StageRoom>(nobody);
export const useStageRoom = (): StageRoom => useContext(StageRoomContext);

/** The page's facts, given again whenever it was drawn: where one changed or a
 * part came, the parts stand in their places before that is seen. */
export function useStageGiven(room: StageRoom, given: StageGiven | null): void {
  useLayoutEffect(() => { room.give(given); });
  useLayoutEffect(() => () => room.give(null), [room]);
}
