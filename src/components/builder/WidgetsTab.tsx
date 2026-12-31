"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { MapWithLayers } from "@/lib/metadata/maps";
import type { LayerField } from "@/lib/layer-service";
import { isNestedType } from "@/lib/nested-text";
import { MAX_WIDGETS, WIDGET_KINDS, widgetWords, type MapWidget } from "@/lib/widgets";
import { randomId } from "@/lib/random-id";
import { SortableCards } from "../widgets/SortableCards";
import type { ReorderHandle } from "../reorder-a11y";
import { IconButton } from "../ui/IconButton";
import { EyeIcon, EyeOffIcon, GripIcon, PlusIcon } from "../ui/icons";
import { SwitchRow } from "../ui/Switch";
import { useUnsavedNote } from "../unsaved-note";
import { useOtherOwner } from "./map-owner";
import { WidgetDraftEditor } from "./widget-editor/WidgetDraftEditor";
import {
  draftOf,
  draftOn,
  draftTouched,
  draftValid,
  emptyDraft,
  materialize as materializeDraft,
  nextDraft,
  type Draft,
} from "./widget-editor/draft";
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
 * assistant come free.
 */

/** A one-shot request to expand a widget's editor (the rail's ⋮). */
export interface WidgetFocus {
  id: string;
  nonce: number;
}



/** The id an unsaved add previews under; replaced by a real one on save. */
const DRAFT_PREVIEW_ID = "widget-draft-preview";

export function WidgetsTab({
  map,
  focus,
  onChange,
  onPreview,
  onPublishedToggle,
}: {
  map: MapWithLayers;
  /** Set when a rail card's ⋮ asked for this widget's editor. */
  focus?: WidgetFocus | null;
  onChange: (widgets: MapWidget[]) => void;
  /** The open editor's state as a live widget —
   *  null when no editor is open or the draft is not yet valid. The
   *  parent overlays it so the rail previews edits in real time. */
  onPreview?: (widget: MapWidget | null) => void;
  onPublishedToggle: (on: boolean) => void;
}) {
  const widgets = map.widgets;
  // What a published map shows is its owner's to choose.
  const otherOwner = useOtherOwner(map);
  const [draft, setDraft] = useState<Draft | null>(null);
  // The widget the open editor goes by: when it changes on the page, what was
  // not typed here follows it, in the same render.
  const [under, setUnder] = useState<MapWidget | null>(null);
  const edited = draft?.id ? widgets.find((w) => w.id === draft.id) : undefined;
  if (draft && edited && edited !== under) {
    setUnder(edited);
    if (under?.id === edited.id) setDraft(draftOn(draft, under, edited));
  }
  // An editor with nothing of its own goes with its widget.
  if (draft && !edited && under?.id === draft.id && !draftTouched(draft, [under])) setDraft(null);
  const touched = draft !== null && draftTouched(draft, widgets);
  useUnsavedNote(touched);
  const [fieldsByLayer, setFieldsByLayer] = useState<
    Record<string, LayerField[]>
  >({});
  const listRef = useRef<HTMLDivElement | null>(null);
  const focusAfterDelete = useFocusAfterDelete(listRef, widgets);

  // The rail's ⋮ opens this row's editor — a one-shot request consumed
  // with the render-phase "previous render info" pattern (the NotePanel
  // reconciliation approach), never an effect.
  const [seenFocus, setSeenFocus] = useState<number | null>(null);
  if (focus && focus.nonce !== seenFocus) {
    setSeenFocus(focus.nonce);
    const widget = widgets.find((w) => w.id === focus.id);
    if (widget) setDraft(draftOf(widget));
  }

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

  const patchDraft = useCallback(
    (patch: Partial<Draft>) =>
      setDraft((d) =>
        d === null ? d : nextDraft(d, patch, map.layers[0]?.id ?? null),
      ),
    [map.layers],
  );

  const valid = draft !== null && draftValid(draft);

  const materialize = useCallback(
    (d: Draft): MapWidget =>
      materializeDraft(
        d,
        d.id ?? DRAFT_PREVIEW_ID,
        d.id === null
          ? true
          : (widgets.find((w) => w.id === d.id)?.visible ?? true),
      ),
    [widgets],
  );

  // The rail previews the open editor live: every valid keystroke flows
  // up as an overlay widget; nothing writes until Save. Keyed on the
  // serialized shape so identical states don't churn. A widget that is gone
  // is not on the map either, whatever was typed for it.
  const previewKey =
    draft && valid && (draft.id === null || edited) ? JSON.stringify(materialize(draft)) : "";
  useEffect(() => {
    if (!onPreview) return;
    onPreview(previewKey ? (JSON.parse(previewKey) as MapWidget) : null);
  }, [previewKey, onPreview]);
  useEffect(() => {
    if (!onPreview) return;
    return () => onPreview(null);
  }, [onPreview]);
  // After a refused save the open editor counts as unsaved work too, a
  // widget that is not complete yet included.
  const { onOpenWidget } = useUnsavedMap();
  const openKey = draft && touched ? JSON.stringify(materialize(draft)) : "";
  useEffect(() => {
    onOpenWidget(openKey ? (JSON.parse(openKey) as MapWidget) : null);
    return () => onOpenWidget(null);
  }, [openKey, onOpenWidget]);

  const save = useCallback(() => {
    if (!draft || !valid) return;
    const widget: MapWidget = {
      ...materialize(draft),
      id: draft.id ?? randomId(),
    };
    // Clear the preview in the same commit as the list change, so the
    // saved widget and its preview never coexist for a frame.
    onPreview?.(null);
    onChange(
      draft.id === null
        ? [...widgets, widget]
        : widgets.map((w) => (w.id === draft.id ? widget : w)),
    );
    setDraft(null);
  }, [draft, valid, widgets, onChange, onPreview, materialize]);

  const editor = useMemo(() => draft && (
    <WidgetDraftEditor
      draft={draft}
      valid={valid}
      layers={map.layers}
      categoryFields={categoryFields}
      numericFields={numericFields}
      fieldsKnown={fieldsKnown}
      patchDraft={patchDraft}
      onCancel={() => setDraft(null)}
      save={save}
    />
  ), [
    draft,
    valid,
    map.layers,
    categoryFields,
    numericFields,
    fieldsKnown,
    patchDraft,
    save,
  ]);

  const row = useCallback(
    (
      id: string,
      floating: boolean,
      dragging?: boolean,
      handle?: ReorderHandle,
    ) => {
      const w = widgets.find((x) => x.id === id);
      if (!w) return null;
      const expanded = !floating && !dragging && draft?.id === w.id;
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
            aria-label={`${w.title} widget`}
            aria-expanded={expanded}
            onClick={() => setDraft(expanded ? null : draftOf(w))}
            onKeyDown={(e) => {
              // Only the head itself expands — keys on the grip (the
              // keyboard reorder activator) or the row buttons bubble
              // through here and must not toggle the editor.
              if (e.target !== e.currentTarget) return;
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                setDraft(expanded ? null : draftOf(w));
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
              <WithMark mark={<UnsavedThing id={`widget:${w.id}`} />}><strong>{w.title}</strong></WithMark>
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
                // An open editor keeps what is typed in it.
                onOptions={() => setDraft((now) => (now?.id === w.id ? now : draftOf(w)))}
                onDelete={() => {
                  if (draft?.id === w.id) {
                    setDraft(null);
                    onPreview?.(null);
                  }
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
    [widgets, draft, editor, onChange, onPreview, focusAfterDelete],
  );

  const adding = draft !== null && draft.id === null;
  return (
    <div className={styles.pane} data-widgets-tab ref={listRef}>
      <h4 className={panel.sectionLabel}>Widgets<UnsavedThing id="widgets" /></h4>

      {widgets.length === 0 && !adding && (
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

      {adding && <div className={styles.row}>{editor}</div>}

      {/* One click opens the editor untyped; the four type cards are the
          editor's own header, so the grid that used to unfold here and
          then disappear is gone. */}
      {!adding && widgets.length < MAX_WIDGETS && (
        <button
          className={styles.add}
          onClick={() => setDraft(emptyDraft())}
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
