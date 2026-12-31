"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { Layer } from "@/lib/metadata/maps";
import type { FieldStats, LayerField } from "@/lib/layer-service";
import { isAggregated, type LayerFilter } from "@/lib/viz";
import type { MapTimeline } from "@/lib/timeline";
import { readsIntervals } from "@/lib/interval-text";
import { windowToRange } from "@/lib/time";
import { boundFromWords, boundInWords, endFromWords, endInWords } from "@/lib/time-bound";
import { DAY_MS, daySpan, holdsDaysOnly, nearestMidnight, wholeDays } from "@/lib/whole-days";
import { BoxInput, FieldBox, TextInput } from "../ui/Field";
import { SearchIcon, TimelineIcon, TrashIcon } from "../ui/icons";
import { IconButton } from "../ui/IconButton";
import { popoverTriggerProps, usePopoverDismiss } from "../ui/Popover";
import { CollapsibleSection } from "./CollapsibleSection";
import { BoundBoxes, outOfOrder, type Side } from "./filters/BoundBoxes";
import { NumericControl } from "./filters/NumericControl";
import { RangeBrush } from "./filters/RangeBrush";
import { useSentFilter } from "./filters/use-sent-filter";
import { useBoundTexts } from "./filters/use-bound-texts";
import { useFieldStats } from "./filters/use-field-stats";
import { useKnownFields } from "./filters/use-known-fields";
import { keptValues } from "./filters/value-count";
import { filterTally, filterWords } from "./style-panel/section-words";
import { useLayerPart } from "./unsaved/marks";
import styles from "./FilterSection.module.css";

interface Props {
  layer: Layer;
  /** The layer's filterable (base) fields. */
  fields: LayerField[];
  onFilters: (filters: LayerFilter[]) => Promise<boolean>;
  /** The map's docked timeline; a time filter row offers to
   * dock itself when the handlers are wired. */
  timeline?: MapTimeline | null;
  onDock?: (field: string) => void;
  onUndock?: () => void;
  /** Live filtering: fields the canvas enforces client-side —
   * their brushes drive the map mid-drag through the preview channel. */
  liveFields?: string[];
  onLivePreview?: (field: string, range: [number, number]) => void;
  onLivePreviewStart?: () => void;
  onLivePreviewEnd?: (accepted: boolean) => void;
  /** Worker fallback for aggregated and otherwise non-delegated sliders. */
  onQueryPreview?: (filters: LayerFilter[]) => void;
  onQueryPreviewStart?: () => void;
  onQueryPreviewEnd?: (accepted: boolean) => void;
}

/** Search and select-all controls appear past this many listed values. */
const LONG_VALUE_LIST = 8;

/** The badge text a field shows in the picker and on its filter card. */
function typeBadge(field: LayerField): string {
  if (field.kind === "numeric") return /INT/.test(field.type) ? "int" : "float";
  if (field.kind === "time") return field.type.startsWith("DATE") ? "date" : "time";
  return "text";
}

/**
 * Per-layer filters: the control matches the field's kind — numeric and time
 * fields brush a range over the field's distribution, text fields pick
 * values — seeded from the data's real extent, applied before aggregation,
 * removable without touching the layer's SQL.
 */
export function FilterSection({
  layer,
  fields,
  onFilters,
  timeline = null,
  onDock,
  onUndock,
  liveFields,
  onLivePreview,
  onLivePreviewStart,
  onLivePreviewEnd,
  onQueryPreview,
  onQueryPreviewStart,
  onQueryPreviewEnd,
}: Props) {
  const { stats, now, read } = useFieldStats(layer);
  const known = useKnownFields(layer.id, fields);
  const filters = layer.filters;
  // Playback needs real features to window — aggregated cells have
  // none; their time filter keeps working without the dock.
  const dockable = !!onDock && !isAggregated(layer.viz);
  const liveSet = new Set(liveFields ?? []);
  const liveFor = (field: string) =>
    onLivePreview && liveSet.has(field)
      ? (range: [number, number]) => onLivePreview(field, range)
      : undefined;
  const liveStartFor = (field: string) =>
    liveSet.has(field) ? onLivePreviewStart : undefined;
  const liveEndFor = (field: string) =>
    liveSet.has(field) ? onLivePreviewEnd : undefined;
  const queryFor = (index: number, field: string) =>
    !liveSet.has(field) && onQueryPreview
      ? (next: LayerFilter) =>
          onQueryPreview(filters.map((f, i) => (i === index ? next : f)))
      : undefined;
  const queryStartFor = (field: string) =>
    !liveSet.has(field) ? onQueryPreviewStart : undefined;
  const queryEndFor = (field: string) =>
    !liveSet.has(field) ? onQueryPreviewEnd : undefined;

  const addFilter = async (field: LayerField) => {
    const s = await read(field.name);
    if (!s) return;
    const next: LayerFilter =
      s.kind === "numeric"
        ? { field: field.name, kind: "range", min: s.min, max: s.max }
        : s.kind === "time"
          ? { field: field.name, kind: "timerange", min: s.min, max: s.max }
          : { field: field.name, kind: "values", values: s.values };
    await onFilters([...filters, next]);
  };

  const update = (index: number, f: LayerFilter) =>
    onFilters(filters.map((x, i) => (i === index ? f : x)));
  const remove = (index: number) => {
    void onFilters(filters.filter((_, i) => i !== index));
  };

  const available = fields.filter(
    (f) => !filters.some((fl) => fl.field === f.name),
  );

  return (
    <CollapsibleSection
      layerId={layer.id} name="filters" label="Filters" owns={["filters", "timeline"]}
      tally={filterTally(filters)} set={filterWords(filters)}
    >

      {filters.map((f, i) => {
        const field = known(f.field);
        return (
          <div key={`${f.field}:${i}`} className={styles.filter}>
            <div className={styles.filterHead}>
              <span className={styles.headLeft}>
                {field && (
                  <span className={styles.badge} data-kind={field.kind}>
                    {typeBadge(field)}
                  </span>
                )}
                <span className={styles.fieldName}>{f.field}</span>
              </span>
              {f.kind === "timerange" &&
                dockable &&
                (() => {
                  const docked =
                    timeline?.layerId === layer.id &&
                    timeline.field === f.field;
                  return (
                    <button
                      className={styles.playback}
                      data-active={docked}
                      aria-label={
                        docked ? "Hide timeline" : "Show on map timeline"
                      }
                      aria-pressed={docked}
                      title={
                        docked
                          ? "Take this filter off the map timeline"
                          : "Play this filter on the map timeline"
                      }
                      onClick={() =>
                        docked ? onUndock?.() : onDock?.(f.field)
                      }
                    >
                      <TimelineIcon /> Playback
                    </button>
                  );
                })()}
              <IconButton
                className={styles.remove}
                tone="danger"
                action="Remove filter"
                icon={<TrashIcon />}
                onClick={() => remove(i)}
              />
            </div>
            {f.kind === "range" ? (
              <NumericControl
                filter={f}
                stats={stats(f.field)}
                columnType={field?.type}
                onChange={(next) => update(i, next)}
                onLive={liveFor(f.field)}
                onLiveStart={liveStartFor(f.field)}
                onLiveEnd={liveEndFor(f.field)}
                onFilterPreview={queryFor(i, f.field)}
                onFilterPreviewStart={queryStartFor(f.field)}
                onFilterPreviewEnd={queryEndFor(f.field)}
              />
            ) : f.kind === "timerange" ? (
              <TimeControl
                filter={f}
                stats={stats(f.field)}
                columnType={field?.type}
                docked={
                  timeline?.layerId === layer.id && timeline.field === f.field
                }
                onChange={(next) => update(i, next)}
                onLive={liveFor(f.field)}
                onLiveStart={liveStartFor(f.field)}
                onLiveEnd={liveEndFor(f.field)}
                onFilterPreview={queryFor(i, f.field)}
                onFilterPreviewStart={queryStartFor(f.field)}
                onFilterPreviewEnd={queryEndFor(f.field)}
              />
            ) : (
              <ValuesControl
                filter={f}
                stats={stats(f.field)}
                columnType={field?.type}
                now={now(f.field)}
                onChange={(next) => void update(i, next)}
              />
            )}
          </div>
        );
      })}

      {available.length > 0 && (
        <AddFilterPicker fields={available} onPick={(f) => void addFilter(f)} />
      )}
    </CollapsibleSection>
  );
}

/** Searchable field picker with kind badges.
 * Trigger and dismissal are the kit's popover contract (adopted here per
 * the ruling): the trigger stays mounted and states the relationship,
 * Escape dismisses from anywhere inside and returns focus to it, an
 * outside pointer dismisses without stealing its target's focus. */
function AddFilterPicker({
  fields,
  onPick,
}: {
  fields: LayerField[];
  onPick: (f: LayerField) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const panelId = useId();
  usePopoverDismiss({
    open,
    onClose: () => setOpen(false),
    contentRef: panelRef,
    triggerRef,
  });
  const q = query.trim().toLowerCase();
  const shown = q ? fields.filter((f) => f.name.toLowerCase().includes(q)) : fields;
  return (
    <div className={styles.pickerWrap}>
      <button
        ref={triggerRef}
        className={styles.add}
        {...popoverTriggerProps(panelId, open)}
        onClick={() => {
          setQuery("");
          setOpen((o) => !o);
        }}
      >
        + Add filter
      </button>
      {open && (
        <div className={styles.picker} id={panelId} ref={panelRef}>
          <FieldBox inner className={styles.searchRow}>
            <SearchIcon />
            <BoxInput
              accepted={null}
              className={styles.search}
              placeholder="Search fields…"
              aria-label="Search fields"
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </FieldBox>
          <ul className={styles.options}>
            {shown.map((f) => (
              <li key={f.name}>
                <button
                  className={styles.option}
                  onClick={() => {
                    setOpen(false);
                    triggerRef.current?.focus();
                    onPick(f);
                  }}
                >
                  <span className={styles.badge} data-kind={f.kind}>
                    {typeBadge(f)}
                  </span>
                  <span className={styles.optionName}>{f.name}</span>
                </button>
              </li>
            ))}
            {shown.length === 0 && (
              <li className={styles.noMatch}>No matching fields</li>
            )}
          </ul>
        </div>
      )}
    </div>
  );
}


// Time bounds travel as ISO strings without timezone; the brush does its
// math in epoch milliseconds under one fixed convention (UTC) at both ends,
// so nothing shifts (plan: timestamp correctness).
function isoToMs(iso: string): number {
  const t =
    iso.length === 10 ? `${iso}T00:00:00` : iso.includes("T") ? iso : iso.replace(" ", "T");
  return Date.parse(`${t}Z`);
}

function msToIso(ms: number): string {
  return new Date(ms).toISOString().slice(0, 19);
}

/** A column's type, kept while the layer's columns are read again. */
function useKnownType(columnType: string | undefined): string | undefined {
  const [type, setType] = useState(columnType);
  if (columnType !== undefined && columnType !== type) setType(columnType);
  return type;
}

type Bounds = { min: string | null; max: string | null };

/** The brush of a column of days after one of its handles was moved from
 * where they stood: at the nearest midnight, with a day between them. */
function onDays([low, high]: [number, number], [from]: [number, number]): [number, number] {
  const [first, end] = [nearestMidnight(low), nearestMidnight(high)];
  if (end > first) return [first, end];
  return low === from ? [first, first + DAY_MS] : [end - DAY_MS, end];
}

function TimeControl({
  filter,
  stats,
  columnType,
  docked = false,
  onChange,
  onLive,
  onLiveStart,
  onLiveEnd,
  onFilterPreview,
  onFilterPreviewStart,
  onFilterPreviewEnd,
}: {
  filter: Extract<LayerFilter, { kind: "timerange" }>;
  stats?: FieldStats;
  /** The column's type, which is unknown while the layer is being read. */
  columnType?: string;
  /** Docked to the map timeline: the widget is the brush,
   * so the row keeps only its precise bound inputs. */
  docked?: boolean;
  onChange: (f: LayerFilter) => Promise<boolean>;
  /** Live preview channel, in epoch-ms GPU range terms. */
  onLive?: (range: [number, number]) => void;
  onLiveStart?: () => void;
  onLiveEnd?: (accepted: boolean) => void;
  onFilterPreview?: (filter: LayerFilter) => void;
  onFilterPreviewStart?: () => void;
  onFilterPreviewEnd?: (accepted: boolean) => void;
}) {
  const sent = useSentFilter(filter), part = useLayerPart("filters");
  const type = useKnownType(columnType);
  // A column of plain days is filtered by whole days. On its brush they reach
  // from the midnight the first one begins at to the one the last one ends at.
  const whole = holdsDaysOnly(type), unit = whole ? DAY_MS : 0;
  /** Stored bounds as the boxes show them; an open end's box is empty. */
  const shown = useCallback((stored: Bounds): readonly [string, string] => {
    const { min, max } = wholeDays(stored, whole);
    return [min === null ? "" : boundInWords(min), max === null ? "" : endInWords(max, type)];
  }, [type, whole]);
  const extent = stats?.kind === "time" ? stats : null;
  const edges = shown({ min: extent?.min ?? null, max: extent?.max ?? null });
  // Two whole days take in all the data as well as its two times do, and fit
  // their boxes. Within one day only the times say anything.
  const days = [extent?.min, extent?.max].map((edge) => (edge ? boundInWords(edge.slice(0, 10)) : ""));
  const hints = days[0] === days[1] ? edges : days;
  const from = extent?.min != null ? isoToMs(extent.min) : null;
  const last = extent?.max != null ? isoToMs(extent.max) : null;
  const to = last === null ? null : last + unit;
  const brushable =
    from !== null && last !== null && to !== null && Number.isFinite(from) && Number.isFinite(last) && from < last;
  /** Where the brush stands for stored bounds. */
  const seat = useCallback((stored: Bounds): [number, number] => {
    const { min, max } = wholeDays(stored, whole);
    const at: [number, number] = [min !== null ? isoToMs(min) : (from ?? 0), max !== null ? isoToMs(max) : (last ?? 0)];
    return whole ? daySpan(at) : at;
  }, [whole, from, last]);
  const [sel, setSel] = useState<[number, number]>(() => seat(filter));
  const selRef = useRef(sel);
  const { texts, refused, now, show, release, refuse, enter, type: write, takeBack, leave } = useBoundTexts(shown(filter));
  const authoritativeRef = useRef(filter);
  const localRef = useRef(false);
  const pendingRef = useRef(0);
  const generationRef = useRef(0);
  const typedSavesRef = useRef(0);

  useEffect(() => { authoritativeRef.current = filter; }, [filter]);
  // By the bounds, as the numeric control does: what is being typed stays
  // where the page goes on with a newer version of the map.
  const { min: storedMin, max: storedMax } = filter;
  useEffect(() => {
    if (localRef.current || pendingRef.current > 0) return;
    const stored = { min: storedMin, max: storedMax };
    const next = seat(stored);
    selRef.current = next;
    setSel(next);
    show(shown(stored));
  }, [storedMin, storedMax, seat, show, shown]);

  if (!stats) return <span className={styles.loading}>Loading…</span>;

  const beginInteraction = () => {
    localRef.current = true;
    generationRef.current += 1;
    release();
    onLiveStart?.();
    onFilterPreviewStart?.();
  };

  const resetToAuthoritative = () => {
    const current = authoritativeRef.current;
    const next = seat(current);
    selRef.current = next;
    setSel(next);
    show(shown(current));
    onLive?.([next[0], next[1] - unit]);
  };

  /** Where the brush stands, as bounds: an end at the extent's edge is open,
   * and one nobody moved keeps the bound it has, to its last digit. */
  const bounds = ([low, end]: [number, number]): Bounds => {
    const high = end - unit, held = wholeDays(filter, whole);
    const stays = (at: number, bound: string | null, edge: number | null) => at === (bound === null ? edge : isoToMs(bound));
    const stored = (ms: number) => (whole ? msToIso(ms).slice(0, 10) : msToIso(ms));
    return {
      min: stays(low, held.min, from) ? filter.min : low <= from! ? null : stored(low),
      max: stays(high, held.max, last) ? filter.max : high >= last! ? null : stored(high),
    };
  };

  const commitSel = async () => {
    if (from === null || to === null) return;
    const generation = generationRef.current;
    localRef.current = false;
    pendingRef.current += 1;
    const { min, max } = bounds(selRef.current);
    let accepted = false;
    try {
      accepted =
        min === filter.min && max === filter.max
          ? true
          : await onChange({ ...filter, min, max });
    } catch {
      accepted = false;
    } finally {
      pendingRef.current -= 1;
    }
    if (generation !== generationRef.current || localRef.current) return;
    if (accepted) {
      show(shown({ min, max }));
    } else {
      resetToAuthoritative();
    }
    onLiveEnd?.(accepted);
    onFilterPreviewEnd?.(accepted);
  };

  const commitText = async (side: Side) => {
    if (!leave(side)) return show(shown(filter));
    // A box that still shows its bound holds exactly that bound. `undefined`
    // is a text that names no date.
    const parse = (s: string, shows: string, stored: string | null, named: (text: string) => string | null) =>
      s === shows ? stored : s.trim() === "" ? null : (named(s) ?? undefined);
    const held = wholeDays(filter, whole);
    // A clock time that is typed says nothing on a column of days.
    const typed = (bound: string | null) => (whole && bound ? bound.slice(0, 10) : bound);
    const min = parse(now.current[0], shown(filter)[0], held.min, (text) => typed(boundFromWords(text)));
    const max = parse(now.current[1], shown(filter)[1], held.max, (text) => typed(endFromWords(text, type)));
    if (min === undefined || max === undefined) {
      return refuse({
        side: min === undefined && (side === 0 || max !== undefined) ? 0 : 1,
        words: "This date cannot be read. Type it like 15 Jun 2025 or 2025-06-15.",
      });
    }
    if (min === held.min && max === held.max) {
      release();
      return show(shown({ min, max }));
    }
    const start = min ?? extent?.min ?? null, end = max ?? extent?.max ?? null;
    const wrong = start === null || end === null ? null : outOfOrder(isoToMs(start), isoToMs(end), side, {
      low: `The start is after the end, ${endInWords(end, type)}. Type an earlier date.`,
      high: `The end is before the start, ${boundInWords(start)}. Type a later date.`,
    });
    if (wrong) return refuse(wrong);
    release();
    const [generation, save] = [generationRef.current, (typedSavesRef.current += 1)];
    const accepted = await onChange({
      ...filter,
      min,
      max,
    });
    // A later save or a drag has the bounds now.
    if (save !== typedSavesRef.current || generation !== generationRef.current) return;
    if (accepted) {
      const next = seat({ min, max });
      selRef.current = next;
      setSel(next);
    } else {
      resetToAuthoritative();
    }
  };

  // Mid-drag: the map windows live; extent-edge bounds preview as open,
  // matching what the commit stores (see NumericControl).
  const livePreview = (moved: [number, number]) => {
    const next = whole ? onDays(moved, selRef.current) : moved;
    selRef.current = next;
    setSel(next);
    if (onLive && from !== null && to !== null) {
      onLive(
        windowToRange([
          next[0] <= from ? null : next[0],
          next[1] >= to ? null : next[1] - unit,
        ]),
      );
    }
    if (onFilterPreview && from !== null && to !== null) {
      onFilterPreview({ ...filter, ...bounds(next) });
    }
  };

  return (
    <>
      {brushable && !docked && (
        <RangeBrush
          from={from}
          to={to}
          sel={sel}
          step={whole ? Math.max(nearestMidnight((to - from) / 200), DAY_MS) : (to - from || 1) / 200}
          bins={extent?.bins ?? []}
          onPreview={livePreview}
          onStart={beginInteraction}
          onCommit={commitSel}
        />
      )}
      <BoundBoxes
        type="text"
        part={part}
        texts={texts}
        accepted={shown(sent)}
        hints={[hints[0] || "from", hints[1] || "to"]}
        inFull={edges.map((edge) => (edge.includes(":") ? edge : undefined))}
        names={[`${filter.field} start`, `${filter.field} end`]}
        refused={refused}
        onEnter={enter}
        onText={write}
        onTakeBack={(side, old) => takeBack(side, old, old === shown(filter)[side])}
        onCommit={(side) => void commitText(side)}
      />
    </>
  );
}

function ValuesControl({
  filter,
  stats,
  columnType,
  now,
  onChange,
}: {
  filter: Extract<LayerFilter, { kind: "values" }>;
  stats?: FieldStats;
  /** The column's type, which is unknown while the layer is being read. */
  columnType?: string;
  /** Whether those are the values the data has now, to count by. */
  now: boolean;
  onChange: (f: LayerFilter) => void;
}) {
  const [query, setQuery] = useState("");
  // A value is stored as the engine writes it, and read as the map says it.
  const intervals = useKnownType(columnType) === "INTERVAL";
  const words = (value: string) => (intervals ? readsIntervals(value) : value);
  // Options: the field's actual values, plus any selected value the bounded
  // list no longer contains (so it stays visible and un-checkable).
  const listed = stats?.kind === "text" ? stats.values : [];
  const options = [...listed, ...filter.values.filter((v) => !listed.includes(v))];
  const selected = new Set(filter.values);
  const long = options.length > LONG_VALUE_LIST;
  const q = query.trim().toLowerCase();
  const shown = q ? options.filter((v) => [v, words(v)].some((text) => text.toLowerCase().includes(q))) : options;
  const kept = keptValues(filter, now ? stats : undefined);

  const toggle = (value: string) => {
    const next = new Set(selected);
    if (next.has(value)) next.delete(value);
    else next.add(value);
    onChange({ ...filter, values: options.filter((v) => next.has(v)) });
  };

  // All/none act on what the search shows, so a narrowed list can be
  // selected in one click without disturbing the rest.
  const selectShown = (on: boolean) => {
    const next = new Set(selected);
    for (const v of shown) {
      if (on) next.add(v);
      else next.delete(v);
    }
    onChange({ ...filter, values: options.filter((v) => next.has(v)) });
  };

  if (options.length === 0) {
    return <span className={styles.loading}>Loading values…</span>;
  }

  return (
    <div className={styles.values}>
      {kept && (
        <p className={styles.kept} role="status">{kept.verb} <b>{kept.count}</b> {kept.noun}</p>
      )}
      {long && (
        <div className={styles.valuesTools}>
          <TextInput
            tier="place"
            className={styles.valuesSearch}
            accepted=""
            placeholder="Search values…"
            aria-label={`Search ${filter.field} values`}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <button className={styles.toolBtn} onClick={() => selectShown(true)}>
            All
          </button>
          <button className={styles.toolBtn} onClick={() => selectShown(false)}>
            None
          </button>
        </div>
      )}
      <div className={styles.valueList}>
        {shown.map((v) => (
          <label key={v} className={styles.valueRow}>
            <input
              type="checkbox"
              checked={selected.has(v)}
              onChange={() => toggle(v)}
            />
            <span className={styles.valueText}>{words(v)}</span>
          </label>
        ))}
        {shown.length === 0 && (
          <span className={styles.noMatch}>No matching values</span>
        )}
      </div>
      {stats?.kind === "text" && stats.truncated && (
        <span className={styles.truncated}>
          only the most frequent values are listed
        </span>
      )}
    </div>
  );
}
