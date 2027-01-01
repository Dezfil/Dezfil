"use client";

import { useEffect, useMemo, useState } from "react";
import type { OperationDef } from "@/lib/operations/catalog";
import type { TableListing } from "../../api";
import { FieldLabel } from "../../ui/Field";
import { layerNameFor } from "../../layer-name";
import { acceptsTable, bareName, geometryClass, nameTaken, typedName } from "./derived-tables";
import {
  helpLine,
  activeParameters,
  initialParameters,
  outOfBounds,
  parameterRelevant,
  whatIsMissing,
  nameProblem,
  prefillNote,
  registeredName,
  tablesNamedIn,
} from "./operation-form";
import type { RecipeSummary } from "./recipe-model";
import { OutputName } from "./OutputName";
import { ParameterRow } from "./parameter-controls";
import { RunFoot } from "./RunFoot";
import { TablePicker } from "./TablePicker";
import type { ToolForm } from "./tool-drafts";
import type { RunFailure } from "./use-author-step";
import { useOutputName } from "./use-output-name";
import { useDryRun, useSteadyPreview, type DryRunGate } from "./use-dry-run";
import { filteredSql } from "@/lib/query/compile";
import type { LayerFilter } from "@/lib/viz";
import styles from "./ParameterForm.module.css";

/**
 * The parameter form and its Result section.
 *
 * **This is the flagship moment of the phase** — what happens when the user
 * presses Run — and the record's amendment A1 decided its shape: a labelled
 * two-column grid rather than 05's plain sentence, on the readability argument
 * that the two facts deciding whether an operation is legal (each candidate
 * input's feature count and geometry class) are visible *before* the picker
 * opens, which the sentence could not do.
 *
 * The Result section carries an editable output **Table name** whose promise
 * is kept — the name shown is the name the registry will use — and the
 * sentence saying what the run makes: a dataset always, a layer wherever the
 * layer service accepts the result. The *On the map* checkbox is retired by
 * the one-step pivot; the dry run's answer is what lets the table-only case be
 * said before Run rather than discovered after it.
 */

/** The aggregates a carried value can take. Type-checked against the engine's
 * own union, so a seventh added server-side fails this build rather than
 * quietly disappearing from the form. */

export interface AuthoredStep {
  operation: string;
  parameters: Record<string, unknown>;
  /** Author from this layer, so the API captures its filtered SQL. Only the
   * SQL step consumes it; every other verb names a table. */
  fromLayerId?: string;
  /** D1's derived display name — what the layer is called wherever the
   * layer service accepts the result. The *On the map* checkbox is
   * retired: a mappable result becomes a layer in the same gesture,
   * always, and the server's own boundary decides mappability. */
  displayName: string;
  /** The form that asks, for what is said of its settings afterwards. */
  form: symbol;
  /** What the check before Run warned of, for the result to say again. */
  warnings: string[];
}

export function ParameterForm({
  operation,
  tables,
  recipes,
  mapId,
  originLayer,
  running,
  failure,
  kept,
  onKeep,
  onStartFresh,
  onRun,
}: {
  operation: OperationDef;
  tables: TableListing[];
  recipes: RecipeSummary[];
  /** The map being built — the sketches group needs it. */
  mapId?: string | null;
  /** The layer the door arrived through, when it did. */
  originLayer: { id: string; name: string; sql: string; filters?: unknown[] } | null;
  /** The tool that runs now, by its label; null while none does. */
  running: string | null;
  failure: RunFailure | null;
  /** The form as it was left, for one that goes on. */
  kept?: ToolForm | null;
  /** Hears of the form once something in it was typed, picked or run, and
   * at every change after. */
  onKeep?: (form: ToolForm) => void;
  /** Empties the form; offered once it holds something. */
  onStartFresh?: () => void;
  onRun: (step: AuthoredStep) => void;
}) {
  const prefilled = useMemo(
    () => (originLayer ? tablesNamedIn(originLayer.sql, tables) : []),
    [originLayer, tables],
  );
  const [form] = useState(() => kept?.form ?? Symbol(operation.id));
  /** Whether a person changed something in it. */
  const [touched, setTouched] = useState(!!kept);
  const firstInput = operation.inputs[0];
  const [params, setParams] = useState<Record<string, unknown>>(() => {
    if (kept) return kept.params;
    const start = initialParameters(operation);
    // **The door pre-fills the input**: one resolved table, one
    // declared input, **and the table compatible with what the input
    // accepts** — a locked-in value the run must refuse is worse than an
    // empty field with the note saying why.
    if (
      firstInput &&
      prefilled.length === 1 &&
      acceptsTable(firstInput.accepts, prefilled[0])
    ) {
      start[firstInput.name] = typedName(prefilled[0]);
    }
    return start;
  });

  // **The pre-fill survives a late table list.** `/api/tables` can answer
  // after the form is open, and a suggestion computed only at the first render
  // would leave *Analyze…* without the input it promised for the rest of the
  // session. Adjusting during render rather than in an effect, per React's own
  // derived-state pattern.
  const suggestion =
    firstInput &&
    prefilled.length === 1 &&
    acceptsTable(firstInput.accepts, prefilled[0])
      ? typedName(prefilled[0])
      : null;
  const [applied, setApplied] = useState<string | null>(suggestion);
  if (
    firstInput &&
    suggestion !== null &&
    suggestion !== applied &&
    !params[firstInput.name]
  ) {
    setApplied(suggestion);
    setParams((was) => ({ ...was, [firstInput.name]: suggestion }));
  }
  /**
   * **The door's route into a verb whose input is SQL**.
   *
   * `fromLayerId` captures the layer's filtered SQL server-side, so the field
   * stays empty here rather than being filled with something this surface
   * cannot compute. Typing a query instead is the override — a caller who
   * wrote SQL meant that SQL, and sending the layer id anyway would overwrite
   * it on the way out.
   */
  const layerSql =
    originLayer !== null &&
    operation.inputs.length === 0 &&
    operation.parameters.some((p) => p.name === "sql") &&
    String(params.sql ?? "").trim() === "";
  const chosen = firstInput ? params[firstInput.name] : undefined;
  // The result is named after the table alone, whoever owns it. A query of
  // one's own says nothing of the layer's table.
  const inputName = typeof chosen === "string" ? bareName(tables, chosen)
    : firstInput || layerSql ? (prefilled[0]?.name ?? null) : null;
  const taken = useMemo(() => (name: string) => nameTaken(tables, name), [tables]);
  const naming = useOutputName(operation, inputName, taken, kept?.name);
  const name = naming.name.text;
  /** The layer a Select pick arrived through (D1): a
   * topbar-started action whose input came from Select names its result
   * from the picked layer, not from the snake_case table. */
  const [pickedLayer, setPickedLayer] = useState<string | null>(kept?.pickedLayer ?? null);
  const asItStands: ToolForm = { form, params, name: naming.name, pickedLayer };
  useEffect(() => { if (touched) onKeep?.(asItStands); });
  const problem = nameProblem(name, taken);
  /** Whether the input is still what came from the layer the door arrived
   * through: its own query, or the table it reads. */
  const fromLayer = originLayer !== null &&
    (layerSql || (pickedLayer === null && prefilled.length === 1 && chosen === typedName(prefilled[0])));
  /**
   * D1's derived display name: the contextual layer's name as long as the
   * input is that layer's, otherwise the name of the layer it was picked from
   * or the one a layer of the primary input takes, with the served tool
   * label — “Stations (Buffer)”.
   */
  const displayBase = fromLayer ? originLayer.name
    : (pickedLayer ?? layerNameFor(inputName || registeredName(name)));
  const displayName = `${displayBase} (${operation.label})`;

  /** What the layer has to do with the input, as long as it is so: what came
   * from it, or why nothing did while the input is still to be chosen. */
  const layerNote = originLayer === null ? null
    : layerSql ? `This step will run the layer “${originLayer.name}”’s own query, filters and all, exactly as it is now. Type a query above to use that instead.`
    : fromLayer ? (prefillNote(originLayer, prefilled) ?? `Pre-filled from the layer “${originLayer.name}”.`)
    : !firstInput || chosen ? null
    : prefilled.length !== 1 ? prefillNote(originLayer, prefilled)
    : acceptsTable(firstInput.accepts, prefilled[0]) ? null
    : `“${originLayer.name}” holds ${geometryClass(prefilled[0])}, which this tool does not take. Choose the input yourself.`;
  const missing = whatIsMissing(
    operation,
    layerSql ? { ...params, sql: "from the layer" } : params,
  );
  // A number outside its declared bounds blocks the gate exactly like an
  // absent one — the dry run never fires on a value the catalog already
  // refuses. The sentence renders at the field itself.
  const astray = outOfBounds(operation, params);
  const complete = missing.length === 0 && problem === null && astray.length === 0;

  /**
   * **The dry run gates Run**: the check fires once the form is complete and
   * Run arms only when its answer matches the current values. For the door's
   * SQL route the check previews **the same filtered snapshot the committed
   * run captures server-side** — `filteredSql` is the one composition both
   * sides call, which is what makes the preview the run's equal rather than
   * its estimate.
   */
  const sent = activeParameters(operation, params);
  const gate: DryRunGate = useDryRun(
    complete
      ? {
          operation: operation.id, ...(layerSql && mapId ? { writtenIn: { kind: "map" as const, id: mapId } } : {}),
          parameters: layerSql
            ? {
                ...sent,
                sql: filteredSql(
                  originLayer!.sql,
                  (originLayer!.filters ?? []) as LayerFilter[],
                ),
              }
            : sent,
        }
      : null,
  );
  const preview = gate.state === "ready" ? gate.preview : null;
  // The held answer belongs to the inputs it was measured on — every
  // declared table input, since a Union's second table changing is as much
  // a new measurement as its first.
  const shown = useSteadyPreview(gate, [
    ...operation.inputs.map((input) => String(params[input.name] ?? "")),
    // The SQL verb declares no inputs — its source rides the query itself,
    // so an edited query is a new measurement too.
    operation.parameters.some((parameter) => parameter.name === "sql")
      ? String(params.sql ?? "")
      : "",
  ].join("\u0000"));
  /**
   * Why Run is disabled, in the words the form labels things with.
   *
   * A disabled button that says nothing is the roughness the registry row
   * recorded: the verb's other fields look complete, the button is inert, and
   * the control still needed carries no mark. `problem` already has its own
   * sentence, so this only speaks when the reason is *absence*.
   *
   * **The phrases arrive complete**, articles and all, and this only joins
   * them. Prepending "a " here produced *"Choose a features to buffer"* on any
   * verb whose input label is plural — found at the cross-model review.
   */
  const waitingFor =
    problem !== null || missing.length === 0
      ? null
      : `Choose ${
          missing.length === 1
            ? missing[0]
            : `${missing.slice(0, -1).join(", ")} and ${missing[missing.length - 1]}`
        } to run this.`;

  const set = (key: string, value: unknown) => {
    setTouched(true);
    setParams((was) => ({ ...was, [key]: value }));
  };

  return (
    <div className={styles.form} data-parameter-form={operation.id}>
      {/* The blurb, not the reference text; the title and back live on
          the face header now. */}
      <p className={styles.description}>{operation.blurb}</p>
      <div className={styles.grid}>
        {operation.inputs.map((input) => (
          <div key={input.name} className={styles.field}>
            <FieldLabel>{input.label}</FieldLabel>
            <div className={styles.control}>
              <p className={styles.help}>{helpLine(input.description)}</p>
              <TablePicker
                label={input.label}
                tables={tables}
                recipes={recipes}
                mapId={mapId}
                accepts={input.accepts}
                onPickContext={
                  input === firstInput ? setPickedLayer : undefined
                }
                value={
                  typeof params[input.name] === "string" &&
                  params[input.name] !== ""
                    ? (params[input.name] as string)
                    : null
                }
                onPick={(picked) => set(input.name, picked)}
              />
            </div>
          </div>
        ))}
        {operation.parameters
          .filter((p) => p.name !== "name" && parameterRelevant(p, params))
          .map((parameter) => (
            <ParameterRow
              key={parameter.name}
              parameter={parameter}
              value={params[parameter.name]}
              ofInputTable={
                parameter.ofInput && typeof params[parameter.ofInput] === "string"
                  ? (params[parameter.ofInput] as string)
                  : null
              }
              onChange={(value) => set(parameter.name, value)}
            />
          ))}
      </div>

      {layerNote && <p className={styles.prefill} data-prefill-note>{layerNote}</p>}

      {/* The Result section: the last thing read before Run. */}
      <section className={styles.result} data-result-section>
        <p className={styles.eyebrow}>Result</p>
        <OutputName
          value={name}
          problem={problem}
          onChange={(typed) => {
            setTouched(true);
            naming.type(typed);
          }}
          onTakeBack={naming.takeBack}
        />
        {/* **What the run makes, said before Run**. The
            table-only case is known from the catalog where the verb declares
            no geometry, and from the dry run where only a probe can tell;
            either way the sentence is on screen before the gesture, and no
            map action is offered that cannot succeed. */}
        <p className={styles.help} data-result-note>
          {operation.outputGeometry.kind === "none" ||
          preview?.geometry === "none"
            ? "Saved as a table. No layer: this result has no geometry."
            : operation.outputGeometry.kind === "fixed" || preview
              ? "Saved as a table and added to the map."
              : // Probed or input-following geometry is not known until the
                // dry run answers — the sentence completes when it does, and Run cannot arm before
                // then anyway.
                "Saved as a table."}
        </p>
      </section>

      <RunFoot
        waitingFor={waitingFor}
        complete={complete}
        gate={gate}
        shown={shown}
        running={running}
        failure={failure}
        form={form}
        onStartFresh={touched ? onStartFresh : undefined}
        onRun={(warnings) => {
          setTouched(true);
          onKeep?.(asItStands);
          onRun({
            operation: operation.id,
            parameters: { ...sent, name },
            ...(layerSql && originLayer ? { fromLayerId: originLayer.id } : {}),
            displayName,
            form,
            warnings,
          });
        }}
      />
    </div>
  );
}
