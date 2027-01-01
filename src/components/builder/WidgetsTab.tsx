"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { MapWithLayers } from "@/lib/metadata/maps";
import type { LayerField } from "@/lib/layer-service";
import { isNestedType } from "@/lib/nested-text";
import { MAX_WIDGETS, WIDGET_KINDS, widgetWords, type MapWidget } from "@/lib/widgets";
import { randomId } from "@/lib/random-id";
import { SortableCards } from "../widgets/SortableCards";
import type { ReorderHandle } from "../reorder-a11y";
import { IconButton } from "../ui/IconButton";
import { EyeIcon, EyeOffIcon, GripIcon, PlusIcon } from "../ui/icons";
import { NotSavedMark } from "../ui/StateCard";
import { SwitchRow } from "../ui/Switch";
import { useOtherOwner } from "./map-owner";
import type { MapSave } from "./use-mutation-lane";
import { WidgetDraftEditor } from "./widget-editor/WidgetDraftEditor";
import { draftValid, materialize } from "./widget-editor/draft";
import type { WidgetDrafts } from "./widget-editor/use-widget-drafts";
import { WidgetWaiting } from "./widget-row/WidgetWaiting";
import { UnsavedThing, useUnsavedMap, WithMark } from "./unsaved/marks";
import { useFocusAfterDelete } from "./widget-row/after-delete";
import { WidgetRowMenu } from "./widget-row/WidgetRowMenu";
import panel from "./panel.module.css";
import styles from "./WidgetsTab.module.css";

/**
 * The Widgets tab: dashboard cards — widgets and notes — as an accordion
 * of draggable rows. A row expands into its editor in place; adds append a
 * fresh expanded editor. Every change lands through one callback as the
 * full ordered list — the parent PATCHes the map, so undo/redo and the
 * assistant come free. What is typed in the editors is the builder's to keep
 * (widget-editor/use-widget-drafts.ts): this tab goes when another one opens.
 */

export function WidgetsTab({
  map,
  drafts,
  onChange,
  onPublishedToggle,
}: {
  map: MapWithLayers;
  drafts: WidgetDrafts;
  /** `answered` hears what becomes of the save. */
  onChange: (widgets: MapWidget[], answered?: MapSave["answered"]) => void;
  onPublishedToggle: (on: boolean) => void;
}) {
  const widgets = map.widgets;
  // What a published map shows is its owner's to choose.
  const otherOwner = useOtherOwner(map);
  const open = drafts.open, draft = open?.draft ?? null;
  // What is typed for a widget, and a change of it that was refused.
  const { changes } = useUnsavedMap();
  const unsaved = useCallback((id: string) => drafts.unsaved(id) || changes.some((change) => change.id === `widget:${id}`), [drafts, changes]);
  const [fieldsByLayer, setFieldsByLayer] = useState<
    Record<string, LayerField[]>
  >({});
  const listRef = useRef<HTMLDivElement | null>(null);
  const focusAfterDelete = useFocusAfterDelete(listRef, widgets);

  // Field options for the draft's layer, cached per layer id.
  const draftLayer = draft?.layerId ?? null;
  useEffect(() => {
    if (!draftLayer || fieldsByLayer[draftLayer]) return;
    let stale = false;
    void fetch(`/api/layers/${draftLayer}/fields`)
      .then((r) => (r.ok ? r.json() : null))
      .then((body: { filterable?: LayerField[] } | null) => {
        if (!stale && body?.filterable) {
          setFieldsByLayer((prev) => ({
            ...prev,
            [draftLayer]: body.filterable!,
          }));
        }
      });
    return () => {
      stale = true;
    };
  }, [draftLayer, fieldsByLayer]);

  const fields = useMemo(
    () => (draftLayer ? (fieldsByLayer[draftLayer] ?? []) : []),
    [draftLayer, fieldsByLayer],
  );
  const numericFields = useMemo(
    () => fields.filter((f) => f.kind === "numeric"),
    [fields],
  );
  const categoryFields = useMemo(
    // Any non-time field can group; text is the common case, and low-
    // cardinality numerics group fine through the VARCHAR cast. A list or a
    // row makes no category a person reads; a widget that has one keeps it.
    () => fields.filter((f) => f.kind !== "time" && (f.name === draft?.field || !isNestedType(f.type))),
    [fields, draft?.field],
  );
  const fieldsKnown = draftLayer !== null && fieldsByLayer[draftLayer] !== undefined;

  const full = widgets.length >= MAX_WIDGETS;
  const valid = draft !== null && draftValid(draft);
  const save = useCallback(() => {
    if (!open || !draftValid(open.draft) || (full && !open.on)) return;
    const { draft, on } = open;
    const widget = materialize(draft, on?.id ?? randomId(), on?.visible ?? true);
    onChange(on ? widgets.map((w) => (w.id === on.id ? widget : w)) : [...widgets, widget], drafts.saved(widget));
  }, [open, full, widgets, onChange, drafts]);

  const editor = useMemo(() => open && (
    <WidgetDraftEditor
      draft={open.draft}
      valid={valid}
      full={full && !open.on}
      layers={map.layers}
      categoryFields={categoryFields}
      numericFields={numericFields}
      fieldsKnown={fieldsKnown}
      patchDraft={drafts.patch}
      onCancel={() => drafts.discard(open.key)}
      save={save}
    />
  ), [open, valid, full, map.layers, categoryFields, numericFields, fieldsKnown, drafts, save]);

  const row = useCallback(
    (
      id: string,
      floating: boolean,
      dragging?: boolean,
      handle?: ReorderHandle,
    ) => {
      const w = widgets.find((x) => x.id === id);
      if (!w) return null;
      const expanded = !floating && !dragging && open?.key === w.id;
      const toggle = () => (expanded ? drafts.close() : drafts.show(w.id));
      const words = widgetWords(w.type);
      return (
        <div
          className={styles.row}
          data-hidden={w.visible ? undefined : ""}
          data-widget-row
          data-expanded={expanded ? "" : undefined}
        >
          <div
            className={styles.rowHead}
            data-widget-head={w.id}
            role="button"
            tabIndex={0}
            aria-label={`${w.title} widget${unsaved(w.id) ? ", unsaved" : ""}`}
            aria-expanded={expanded}
            onClick={toggle}
            onKeyDown={(e) => {
              // Only the head itself expands — keys on the grip (the
              // keyboard reorder activator) or the row buttons bubble
              // through here and must not toggle the editor.
              if (e.target !== e.currentTarget) return;
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                toggle();
              }
            }}
          >
            <button
              type="button"
              ref={handle?.ref}
              {...handle?.attributes}
              className={`${styles.grip} ${panel.hint}`}
              data-hint="Drag or Space to reorder"
              aria-label={`Reorder ${w.title}`}
            >
              <GripIcon />
            </button>
            <div className={styles.name}>
              <WithMark mark={drafts.unsaved(w.id) ? <NotSavedMark /> : <UnsavedThing id={`widget:${w.id}`} />}><strong>{w.title}</strong></WithMark>
              <small>{WIDGET_KINDS[w.type]}</small>
            </div>
            <span className={styles.actions} data-no-dnd>
              <IconButton
                className={styles.rowBtn}
                tone={w.visible ? "accent" : "default"}
                action={w.visible ? words.hide : words.show}
                of={w.title}
                icon={w.visible ? <EyeIcon /> : <EyeOffIcon />}
                onClick={(e) => {
                  e.stopPropagation();
                  onChange(
                    widgets.map((x) =>
                      x.id === w.id ? { ...x, visible: !x.visible } : x,
                    ),
                  );
                }}
              />
              <WidgetRowMenu
                widget={w}
                onOptions={() => drafts.show(w.id)}
                onDelete={() => {
                  drafts.remove(w.id);
                  focusAfterDelete(w.id);
                  onChange(widgets.filter((x) => x.id !== w.id));
                }}
              />
            </span>
          </div>
          {expanded && editor}
        </div>
      );
    },
    [widgets, open, drafts, unsaved, editor, onChange, focusAfterDelete],
  );

  const adding = open !== null && !open.on;
  return (
    <div className={styles.pane} data-widgets-tab ref={listRef}>
      <h4 className={panel.sectionLabel}>Widgets<UnsavedThing id="widgets" /></h4>

      {widgets.length === 0 && !adding && drafts.waiting.length === 0 && (
        <p className={styles.empty}>No widgets yet.</p>
      )}

      <SortableCards
        ids={widgets.map((w) => w.id)}
        onReorder={(ids) =>
          onChange(
            ids
              .map((id) => widgets.find((w) => w.id === id))
              .filter((w): w is MapWidget => w !== undefined),
          )
        }
        render={row}
        overlayWidth="100%"
        keyboardNames={new Map(widgets.map((w) => [w.id, w.title]))}
      />

      {drafts.waiting.map(({ key, draft }) => <WidgetWaiting key={key} draft={draft} full={full} onOpen={() => drafts.show(key)} />)}
      {adding && <div className={styles.row}>{editor}</div>}

      {/* One click opens the editor untyped; the four type cards are the
          editor's own header, so the grid that used to unfold here and
          then disappear is gone. */}
      {!adding && !full && (
        <button
          className={styles.add}
          onClick={drafts.add}
          data-add-widget-row
        >
          <PlusIcon /> Add widget
        </button>
      )}

      <div className={styles.toggleRow}>
        <SwitchRow
          label={<>Show widgets on published view<UnsavedThing id="widgetsPublished" /></>}
          checked={map.widgetsPublished}
          disabled={otherOwner !== null}
          onChange={(e) => onPublishedToggle(e.target.checked)}
        />
        {otherOwner !== null && <p className={styles.toggleNote}>Only {otherOwner} can change this.</p>}
      </div>
    </div>
  );
}
