"use client";

import { useEffect, useId, useRef, useState } from "react";
import { columnTypeWords } from "@/lib/column-type-words";
import type { GeometryFormat } from "@/lib/geometry-evidence";
import { fieldError, FieldLabel, FieldMessage, Select, TextInput } from "../ui/Field";
import { IconButton } from "../ui/IconButton";
import { FormatH3Icon, FormatJsonIcon, FormatPairIcon, FormatWkbIcon, FormatWktIcon, InfoIcon, SwapIcon } from "../ui/icons";
import { acceptedColumns } from "./columns";
import { AMBIGUOUS_PAIR, awaitsProjection, countSentence, pairHint, panelNotice, projectionLine } from "./derivations";
import { FORMAT_ORDER } from "./opening-choice";
import type { PanelController, PanelState } from "./panel-controller";
import { CURATED_PROJECTIONS, projectionFieldValue, takesProjection } from "./projection";
import styles from "./SetGeometryPanel.module.css";

/** The drawn format list: label and the example beside it. Each
 * button's accessible name is its label alone; the example stays visible. */
const FORMATS: Record<GeometryFormat, { label: string; example: string; Icon: () => React.JSX.Element }> = {
  pair: { label: "Coordinate pair", example: "two number columns", Icon: FormatPairIcon },
  wkt: { label: "WKT text", example: "POINT(…), LINESTRING(…)", Icon: FormatWktIcon },
  geojson: { label: "GeoJSON", example: '{"type": …}', Icon: FormatJsonIcon },
  wkb: { label: "WKB hex", example: "0101000020…", Icon: FormatWkbIcon },
  h3: { label: "H3 cell", example: "881f1d4899fffff", Icon: FormatH3Icon },
};

/** Past this many letters a name may not fit into half the panel. */
const FITS = 12;

/** The columns by their kind, each kind as a heading in the open list, and
 * each column with the database's own word for its type. The closed field then
 * shows the name alone, which is what one looks for, or asks for a column
 * while none is chosen. */
function ColumnSelect({ value, options, onChange, label }: {
  value: string;
  options: { name: string; type: string }[];
  onChange: (name: string) => void;
  label: string;
}) {
  const kinds = [...new Set(options.map((c) => columnTypeWords(c.type)))]
    .map((kind) => [kind, options.filter((c) => columnTypeWords(c.type) === kind)] as const);
  const long = value.length > FITS;
  return (
    <Select value={value} aria-label={label} data-hint={long ? value : undefined} data-hint-always={long ? "" : undefined} onChange={(e) => onChange(e.target.value)}>
      {value === "" && <option value="">Choose a column</option>}
      {kinds.map(([kind, columns]) => (
        <optgroup key={kind} label={kind}>
          {columns.map((c) => <option key={c.name} value={c.name} title={c.type}>{c.name}</option>)}
        </optgroup>
      ))}
    </Select>
  );
}

/** The Other EPSG code field (03 C): committed as it settles, and on Enter
 * or blur, so a typed code asks for one preview rather than one a digit. */
function OtherCodeField({ text, onCommit, ...wrong }: { text: string; onCommit: (text: string) => void } & ReturnType<typeof fieldError>) {
  const [local, setLocal] = useState(text);
  const timer = useRef<number | null>(null);
  const latest = useRef(onCommit);
  useEffect(() => {
    latest.current = onCommit;
  }, [onCommit]);
  useEffect(() => () => { if (timer.current !== null) window.clearTimeout(timer.current); }, []);
  const commit = (value: string) => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
    if (value !== text) latest.current(value);
  };
  return (
    <TextInput
      {...wrong}
      className={styles.mono}
      value={local}
      placeholder="EPSG code, for example 31467"
      aria-label="EPSG code"
      inputMode="numeric"
      onChange={(e) => {
        const value = e.target.value;
        setLocal(value);
        if (timer.current !== null) window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => commit(value), 350);
      }}
      onBlur={() => commit(local)}
      onKeyDown={(e) => { if (e.key === "Enter") commit(local); }}
    />
  );
}

/**
 * The set-geometry controls (03 P and C): the format, the column or the
 * pair with its swap, the projection with its Other code entry and the line
 * about it, the notice, the hint and the count sentence, in the drawn order.
 * They take their data and callbacks from the panel's state and know nothing
 * of the page, so Add data's column matching can reuse them. That surface
 * draws no map, and with `hasMap` off nothing here sends the person to one.
 */
export function SetGeometryControls({ state, controller, hasMap = true }: { state: PanelState; controller: PanelController; hasMap?: boolean }) {
  const lineId = useId();
  const codeId = useId();
  const { inspection, choice, marked, preview } = state;
  if (inspection === null) return null;
  const native = inspection.geometryColumn !== null && choice.columns.includes(inspection.geometryColumn);
  const options = acceptedColumns(choice.format, inspection.columns, inspection.geometryColumn, native);
  const notice = panelNotice(preview.answer);
  const line = projectionLine(state.suggestedBecause, notice, hasMap);
  const awaited = awaitsProjection(preview.answer) && choice.projection.kind === "implicit";
  const fieldMarked = marked || line?.kind === "not-degrees";
  const field = projectionFieldValue(choice, inspection.geometryRecord, marked || awaited);
  const wrongCode = notice?.kind === "projection" ? notice.text : null;
  const count = awaited && preview.answer?.canApply ? null : countSentence(preview.answer);
  return (
    <div className={styles.body}>
      <div className={styles.field}>
        <FieldLabel id="set-geometry-format">Format</FieldLabel>
        <div className={styles.formats} role="group" aria-labelledby="set-geometry-format">
          {FORMAT_ORDER.map((format) => {
            const { label, example, Icon } = FORMATS[format];
            return (
              <button key={format} type="button" aria-label={label} aria-pressed={choice.format === format} onClick={() => controller.setFormat(format)}>
                <Icon />
                <span className={styles.formatLabel}>{label}</span>
                <span className={styles.formatExample}>{example}</span>
              </button>
            );
          })}
        </div>
      </div>

      {choice.format === "pair" ? (
        <div className={styles.pair}>
          <label className={styles.field}>
            <FieldLabel>Longitude · x</FieldLabel>
            <ColumnSelect label="Longitude column" value={choice.columns[0] ?? ""} options={options} onChange={(name) => controller.setColumn(0, name)} />
          </label>
          <IconButton className={styles.swap} action="Swap the two columns" icon={<SwapIcon />} onClick={() => controller.swap()} />
          <label className={styles.field}>
            <FieldLabel>Latitude · y</FieldLabel>
            <ColumnSelect label="Latitude column" value={choice.columns[1] ?? ""} options={options} onChange={(name) => controller.setColumn(1, name)} />
          </label>
        </div>
      ) : (
        <label className={styles.field}>
          <FieldLabel>Column</FieldLabel>
          <ColumnSelect label="Column" value={choice.columns[0] ?? ""} options={options} onChange={(name) => controller.setColumn(0, name)} />
        </label>
      )}
      {notice?.kind === "issue" && (
        <p className={styles.notice} data-notice="issue" role="status">
          <InfoIcon />
          <span>{notice.text}</span>
        </p>
      )}
      {!notice && hasMap && pairHint(inspection.candidates, choice) && <p className={styles.hint}>{AMBIGUOUS_PAIR}</p>}

      {takesProjection(choice.format) && (
        <div className={styles.field}>
          <label className={styles.field}>
            <FieldLabel note="the numbers are in">Projection</FieldLabel>
            <Select value={field.value} aria-label="Projection" data-attn={fieldMarked || undefined} data-field="projection" aria-describedby={line ? lineId : undefined} onChange={(e) => controller.chooseProjection(e.target.value)}>
              {field.value === "" && <option value="">Choose a projection</option>}
              {CURATED_PROJECTIONS.map((p) => (
                <option key={p.epsg} value={String(p.epsg)}>{p.name} (EPSG:{p.epsg})</option>
              ))}
              <option value="other">Other EPSG code…</option>
            </Select>
          </label>
          {field.value === "other" && <OtherCodeField text={field.text} onCommit={(text) => controller.typeOtherCode(text)} {...fieldError(wrongCode, codeId)} />}
          <FieldMessage id={codeId} polite data-notice="projection">{wrongCode}</FieldMessage>
          {/* It comes by itself, once the rows were read: the place for it
              stands before, so that it is read out. */}
          <div role="status" className={styles.line}>
            {line?.kind === "suggested" && <p id={lineId} className={styles.hint} data-projection-line="suggested">{line.text}</p>}
            {line?.kind === "not-degrees" && (
              <p id={lineId} className={styles.notice} data-notice="not-degrees">
                <InfoIcon />
                <span>{line.text}</span>
              </p>
            )}
          </div>
        </div>
      )}

      {count && (
        <p className={styles.count} data-zero={count.readable === 0 || undefined}>
          {count.readable === 0 ? (
            <span className={styles.bad}><b>0</b> of {count.total} sampled rows can be read.</span>
          ) : (
            <>
              <span><b>{count.readable}</b> of {count.total} sampled rows read as {count.kind}.</span>
              {count.unreadable > 0 && <span className={styles.bad}><b>{count.unreadable}</b> could not be read. They keep no geometry.</span>}
            </>
          )}
        </p>
      )}
      {count && preview.answer?.unreadableReason && <p className={styles.hint} data-unreadable-reason="">{preview.answer.unreadableReason}</p>}
    </div>
  );
}
