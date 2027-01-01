"use client";

import type { Layer } from "@/lib/metadata/maps";
import type { LayerField } from "@/lib/layer-service";
import {
  MAX_WIDGETS,
  WIDGET_TITLE_MAX,
  WIDGET_UNIT_MAX,
  WIDGET_NOTE_MAX,
  WIDGET_FORMATS,
  WIDGET_KINDS,
  type WidgetAgg,
  type WidgetFormat,
  type WidgetType,
} from "@/lib/widgets";
import { useId, type ReactNode } from "react";
import { tooLong } from "../../name-limit";
import { fieldError, FieldLabel, FieldMessage, Select, Textarea, TextInput } from "../../ui/Field";
import type { Draft } from "./draft";
import { suggestTitle, WIDGET_TYPES } from "./draft";
import styles from "../WidgetsTab.module.css";

/** Minimal glyphs in the visualization grid's voice. */
function tileIcon(paths: ReactNode): ReactNode {
  return (
    <svg
      viewBox="0 0 24 24"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      {paths}
    </svg>
  );
}

const TYPE_ICONS: Record<WidgetType, ReactNode> = {
  formula: tileIcon(<path d="M9.5 4 7.5 20M16.5 4l-2 16M4 9.5h16M4 14.5h16" />),
  category: tileIcon(<path d="M4 6h12M4 12h16M4 18h8" />),
  histogram: tileIcon(<path d="M5 20v-9M10 20V5M15 20v-8M20 20v-5" />),
  note: tileIcon(
    <>
      <rect x="4.5" y="4.5" width="15" height="15" rx="3" />
      <path d="M8.5 10h7M8.5 14h4.5" />
    </>,
  ),
};

const FORMAT_LABELS: Record<WidgetFormat, string> = {
  compact: "Compact (12.3k)",
  percent: "Percent (1.0%)",
  percent2: "Percent (1.00%)",
  integer: "Integer",
  decimal1: "1 decimal",
  decimal2: "2 decimals",
};

const NO_NUMBERS = "no column with numbers";

/** The columns that fit, or a line in the place of an empty list. */
function ColumnPick({ value, fields, known, none, elsewhere, onPick }: {
  value: string | null;
  fields: LayerField[];
  known: boolean;
  /** What the layer does not have. */
  none: string;
  /** Another layer can be chosen. */
  elsewhere: boolean;
  onPick: (field: string | null) => void;
}) {
  if (known && fields.length === 0) {
    return <span className={styles.noColumn} data-no-column>{`This layer has ${none}.${elsewhere ? " Choose another layer." : ""}`}</span>;
  }
  return (
    <Select tier="place" className={styles.pick} value={value ?? ""} onChange={(e) => onPick(e.target.value || null)}>
      <option value="">Choose a field…</option>
      {fields.map((f) => <option key={f.name} value={f.name}>{f.name}</option>)}
    </Select>
  );
}

/** The draft's form: the type-specific fields, the title, and the actions.
 *  Extracted from WidgetsTab — behavior unchanged. */
export function WidgetDraftEditor({
  draft,
  valid,
  full = false,
  outdated = false,
  layers,
  categoryFields,
  numericFields,
  fieldsKnown,
  patchDraft,
  onCancel,
  save,
}: {
  draft: Draft;
  valid: boolean;
  /** It is a new one, and the map has as many as it can have. */
  full?: boolean;
  /** Its widget was changed since this was begun, and a save undoes that. */
  outdated?: boolean;
  layers: Layer[];
  categoryFields: LayerField[];
  numericFields: LayerField[];
  /** The layer's columns have been read: a list without any is the answer. */
  fieldsKnown: boolean;
  patchDraft: (patch: Partial<Draft>) => void;
  onCancel: () => void;
  save: () => void;
}) {
  const long = tooLong(draft.title, WIDGET_TITLE_MAX);
  const longId = useId(), fullId = useId(), sinceId = useId();
  return (
    <div className={styles.form} data-widget-form data-no-dnd>
      {/* The one type control, present in every draft state — new, and
          all four types. It used to be two: a four-tile grid that
          started an add and then disappeared, and a three-way segment
          inside the editor that omitted Note, so leaving a note meant
          cancelling and starting over. */}
      <div className={styles.typeGrid} data-widget-type-grid>
        {WIDGET_TYPES.map((t) => {
          const needsLayer = t !== "note" && layers.length === 0;
          return (
            <button
              key={t}
              className={styles.typeTile}
              data-add-type={t}
              data-active={draft.type === t ? "" : undefined}
              aria-pressed={draft.type === t}
              disabled={needsLayer}
              data-hint={needsLayer ? "Add a layer first" : undefined}
              data-hint-always={needsLayer ? "" : undefined}
              aria-describedby={needsLayer ? `widget-reason-${t}` : undefined}
              onClick={() => patchDraft({ type: t })}
            >
              {needsLayer && (
                <span id={`widget-reason-${t}`} hidden>
                  Add a layer first
                </span>
              )}
              {TYPE_ICONS[t]}
              {WIDGET_KINDS[t]}
            </button>
          );
        })}
      </div>

      {draft.type !== null && draft.type !== "note" && layers.length > 1 && (
        <label className={styles.field}>
          <FieldLabel>Layer</FieldLabel>
          <Select
            tier="place"
            className={styles.pick}
            value={draft.layerId ?? ""}
            onChange={(e) => patchDraft({ layerId: e.target.value })}
          >
            {layers.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </Select>
        </label>
      )}

      {draft.type === "formula" && (
        <label className={styles.field}>
          <FieldLabel>Aggregate</FieldLabel>
          <Select
            tier="place"
            className={styles.pick}
            value={draft.agg}
            onChange={(e) => patchDraft({ agg: e.target.value as WidgetAgg })}
          >
            {["count", "sum", "avg", "min", "max"].map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </Select>
        </label>
      )}

      {draft.type !== null &&
        draft.type !== "note" &&
        !(draft.type === "formula" && draft.agg === "count") && (
          <label className={styles.field}>
            <FieldLabel>{draft.type === "category" ? "Group by" : "Field"}</FieldLabel>
            <ColumnPick value={draft.field} known={fieldsKnown} elsewhere={layers.length > 1}
              fields={draft.type === "category" ? categoryFields : numericFields}
              none={draft.type === "category" ? "no column to group by" : NO_NUMBERS}
              onPick={(field) => patchDraft({ field })} />
          </label>
        )}

      {draft.type === "category" && (
        <label className={styles.field}>
          <FieldLabel>Rank by</FieldLabel>
          <Select
            tier="place"
            className={styles.pick}
            value={draft.agg}
            onChange={(e) => patchDraft({ agg: e.target.value as WidgetAgg })}
          >
            <option value="count">count</option>
            <option value="sum">sum of…</option>
            <option value="avg">avg of…</option>
          </Select>
        </label>
      )}

      {draft.type === "category" && draft.agg !== "count" && (
        <label className={styles.field}>
          <FieldLabel>Over field</FieldLabel>
          <ColumnPick value={draft.aggField} known={fieldsKnown} elsewhere={layers.length > 1} fields={numericFields}
            none={NO_NUMBERS} onPick={(aggField) => patchDraft({ aggField })} />
        </label>
      )}

      {draft.type !== null && (
        <div>
          <label className={styles.field}>
            <FieldLabel>Title</FieldLabel>
            <TextInput
              tier="place"
              className={styles.typed}
              value={draft.title}
              {...fieldError(long, longId)}
              onChange={(e) =>
                patchDraft({ title: e.target.value, titled: true })
              }
              // A title nobody typed goes on following the field.
              onTakeBack={(old) =>
                patchDraft({ title: old, titled: draft.id !== null || old !== suggestTitle(draft) })
              }
            />
          </label>
          <FieldMessage id={longId} polite>{long}</FieldMessage>
        </div>
      )}

      {draft.type === "formula" && (
        <>
          <label className={styles.field}>
            <FieldLabel>Unit</FieldLabel>
            <TextInput
              tier="place"
              className={styles.typed}
              value={draft.unit ?? ""}
              maxLength={WIDGET_UNIT_MAX}
              placeholder="km/h, trips, %…"
              onChange={(e) =>
                patchDraft({ unit: e.target.value || null })
              }
            />
          </label>
          <label className={styles.field}>
            <FieldLabel>Format</FieldLabel>
            <Select
              tier="place"
              className={styles.pick}
              value={draft.format ?? ""}
              onChange={(e) =>
                patchDraft({
                  format: (e.target.value || null) as WidgetFormat | null,
                })
              }
            >
              <option value="">Automatic</option>
              {WIDGET_FORMATS.map((f) => (
                <option key={f} value={f}>
                  {FORMAT_LABELS[f]}
                </option>
              ))}
            </Select>
          </label>
          <label className={styles.field}>
            <FieldLabel>Note</FieldLabel>
            <TextInput
              tier="place"
              className={styles.typed}
              value={draft.note ?? ""}
              maxLength={WIDGET_NOTE_MAX}
              placeholder="Caption under the number"
              onChange={(e) => patchDraft({ note: e.target.value || null })}
            />
          </label>
        </>
      )}

      {draft.type === "note" && (
        <label className={styles.field}>
          <FieldLabel>Text</FieldLabel>
          <Textarea
            className={styles.noteText}
            value={draft.note ?? ""}
            maxLength={WIDGET_NOTE_MAX}
            rows={4}
            placeholder={
              "Supports **bold**, *italic*, [links](https://…) " +
              'and "- " lists.'
            }
            onChange={(e) => patchDraft({ note: e.target.value || null })}
          />
        </label>
      )}

      <FieldMessage id={fullId} polite>
        {full ? `This map has ${MAX_WIDGETS} widgets, and no more fit. Delete one to add this one.` : null}
      </FieldMessage>
      {outdated && (
        <p id={sinceId} className={styles.since} data-widget-outdated>This widget was changed since you began. Save writes over that, Cancel shows the new one.</p>
      )}
      <div className={styles.formActions}>
        <button onClick={onCancel}>Cancel</button>
        <button className={styles.save} disabled={!valid || full} aria-describedby={full ? fullId : outdated ? sinceId : undefined} onClick={save}>
          {draft.id === null
            ? draft.type === "note"
              ? "Add note"
              : "Add widget"
            : "Save"}
        </button>
      </div>
    </div>
  );
}
