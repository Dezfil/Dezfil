"use client";

import { useContext, useEffect, useMemo, type ReactNode } from "react";
import type { OperationDef, OperationParameter } from "@/lib/operations/catalog";
import type { TableListing } from "../api";
import { Button } from "../ui/Button";
import { EngineWords } from "../ui/EngineWords";
import { fieldError, FieldLabel, FieldMessage, TextInput } from "../ui/Field";
import { IconButton } from "../ui/IconButton";
import { XIcon } from "../ui/icons";
import { ParameterRow } from "../builder/drawer/parameter-controls";
import {
  helpLine,
  nameProblem,
  outOfBounds,
  parameterLabel,
  parameterRelevant,
  registeredName,
  whatIsMissing,
} from "../builder/drawer/operation-form";
import { MakesLine } from "../builder/drawer/MakesLine";
import { useDryRun } from "../builder/drawer/use-dry-run";
import { normalName } from "../workflow-producers";
import { effectiveParameters, type CanvasGraph, type NodeMember } from "./graph";
import { outputNameTaken, readerAddressOf } from "./home-names";
import { expectedClass } from "./link-rules";
import { callouts, currentOption, pickerOptions, unproducedOutput } from "./node-panel-model";
import { InputPicker } from "./InputPicker";
import { usePanelDraft, type Draft } from "./use-panel-draft";
import { CopyWords } from "./CopyWords";
import { NodeCallouts } from "./NodeCallouts";
import { OutputFacts } from "./OutputFacts";
import { PanelPart, ReadsChips } from "./PanelPart";
import { RunContext } from "./run-context";
import { useCanvasRecovery } from "./WorkflowRecovery";
import { NotSavedMark } from "../ui/StateCard";
import styles from "./WorkflowCanvas.module.css";

const LOCK_REASON_ID = "panel-lock-reason";

/** What the lock, or the run in flight the node is part of, holds still. */
function Held({ inert, locked, children }: { inert: boolean; locked: boolean; children: ReactNode }) {
  return (
    <fieldset className={styles.inert} disabled={inert} data-inert={inert || undefined} aria-describedby={locked ? LOCK_REASON_ID : undefined}>
      {children}
    </fieldset>
  );
}

/**
 * The node panel of whoever may edit the canvas: the API's callouts in
 * order, one picker per input, Reads for the SQL node, every parameter
 * shape under the drawer's rules and words, the output's name under the
 * name rule, the dry run's preview beside the produced output's facts, and
 * Remove node at the end.
 *
 * **What is typed stays typed.** The panel holds a draft of the node's
 * effective definition; each accepted change lands as made through the
 * edit coordinator, a refused one keeps the field's value and shows the
 * API's reason at the field, and a locally invalid one is never sent.
 */
export function NodeForm({
  recipeId,
  member,
  operation,
  graph,
  operations,
  tables,
  onRemove,
  lockReason,
}: {
  /** The workflow the node is in: its dry run binds where the run will. */
  recipeId: string;
  member: NodeMember;
  /** What the catalog says of the node's operation, when it serves it. */
  operation: OperationDef | null;
  graph: CanvasGraph;
  operations: OperationDef[];
  tables: TableListing[];
  onRemove: (member: NodeMember) => void;
  /** The canvas lock's reason while locked: the definition reads, nothing edits. */
  lockReason: string | null;
}) {
  const { stale } = useCanvasRecovery();
  const step = member.step;
  const effective = useMemo(() => effectiveParameters(step), [step]);

  // The draft, the debounce, the flush and Discard edit: the panel's own
  // hook (where a field's focus session is minted).
  const { values, refusals, set, discard, sent, setInvalid } = usePanelDraft({ step, operation, effective });

  /** The mark beside a field's name, once saving has stopped and the field
   * holds something the server does not. */
  const unsaved = (name: string) =>
    stale && JSON.stringify(values[name] ?? null) !== JSON.stringify(effective[name] ?? null) ? <NotSavedMark className={styles.fieldMark} /> : null;

  // An unsettled member of the run in flight is read-only until it settles: the run callout says
  // why; the controls are inert.
  const unsettled = member.run !== null && (member.run.word === "waiting" || member.run.word === "queued" || member.run.word === "running");
  // Inert for the run in flight, from the press that asks for it on, or the
  // lock: the fieldsets are disabled, each with its reason.
  const { asked, waits: runWaits } = useContext(RunContext)?.state ?? {};
  const starting = asked === "all" || !!asked?.includes(step.id);
  const locked = lockReason !== null;
  const inert = unsettled || starting || locked;
  const inertReason = unsettled ? "It is part of the run in flight." : starting ? (runWaits === step.id ? "Its run waits for the last change to be saved." : "Its run is starting.") : lockReason;
  // ---- the name rule ----
  const produced = step.output !== null;
  const typedName = typeof values.name === "string" ? values.name : "";
  const siblingHolder = graph.members.find(
    (m) => m.kind === "node" && m.id !== member.id && normalName(m.outputName) === normalName(registeredName(typedName || "x")),
  );
  // Taken where the output lands or would shadow: the home or the reader's own space.
  const tableTaken = outputNameTaken(tables, graph.home);
  const nameIssue = produced
    ? null
    : (nameProblem(typedName, tableTaken) ??
      (siblingHolder && siblingHolder.kind === "node" && typedName.trim() !== ""
        ? `Another node of this workflow (${siblingHolder.label}) already declares "${registeredName(typedName)}". Choose another name.`
        : null));
  // What stands under the name: the panel's own check, else the server's refusal.
  const nameWrong = produced ? null : (nameIssue ?? refusals.name ?? null);

  // ---- the drawer's rules on the draft (9) ----
  const missing = operation ? whatIsMissing(operation, values) : [];
  const astray = operation ? outOfBounds(operation, values) : [];
  // The Output section names the field that is invalid; the sentence
  // itself is said once, at the field.
  const invalid = operation
    ? operation.parameters
        .filter((p) => p.type === "number" || p.type === "number_list")
        .filter((p) => {
          const alone: Draft = { ...values };
          for (const q of operation.parameters) if (q.name !== p.name && (q.type === "number" || q.type === "number_list")) delete alone[q.name];
          return outOfBounds(operation, alone).length > 0;
        })
        .map((p) => parameterLabel(p.name))
    : [];
  const complete = operation !== null && missing.length === 0 && astray.length === 0 && nameIssue === null;
  useEffect(() => {
    setInvalid(
      astray.length > 0
        ? `Fix the ${invalid.join(" and the ")} first: ${astray.join(" ")}`
        : nameIssue
          ? `Fix the name first: ${nameIssue}`
          : null,
    );
  });

  const firstInput = operation?.inputs[0] ?? null;
  // A field parameter names the columns of the input the catalog declares
  // for it (a join's right key reads the right table), else the first,
  // asked for as the reader addresses the dataset the input names.
  const inputOf = (parameter: OperationParameter): string | null => {
    const port = parameter.ofInput ?? firstInput?.name ?? null;
    return port && typeof values[port] === "string" ? (values[port] as string) : null;
  };
  const tableFor = (parameter: OperationParameter): string | null => {
    const name = inputOf(parameter);
    if (!name || unproducedOutput(name, graph, tables)) return null;
    return readerAddressOf(name, graph, tables);
  };
  const unproducedInputs = operation
    ? operation.inputs
        .map((i) => (typeof values[i.name] === "string" ? (values[i.name] as string) : null))
        .filter((n): n is string => n !== null && unproducedOutput(n, graph, tables))
    : [];
  const producedTable = step.output ? (tables.find((t) => t.id === step.output!.id) ?? null) : null;
  // An input that names an output nothing has produced yet: the dry run
  // would only find the table missing, so it is not asked; the preview
  // says it comes after that node runs.
  // The SQL node's reads are the API's, for the definition it holds: they
  // are consulted while the draft's query is that definition's.
  const sqlReads = member.sql && values.sql === effective.sql ? step.reads : [];
  const waitingOn = [
    ...(operation?.inputs ?? []).map((i) => (typeof values[i.name] === "string" ? (values[i.name] as string) : null)),
    ...sqlReads,
  ].find((n) => unproducedOutput(n, graph, tables));
  // The dry run reads the node's parameters in the workflow's context, its
  // SQL home and declared outputs, so the preview binds like the run will.
  const gate = useDryRun(
    complete && operation && !waitingOn
      ? { operation: operation.id, parameters: withoutName(sent), writtenIn: { kind: "workflow", id: recipeId } }
      : null,
  );
  const expected = expectedClass(member, graph, operations, tables);

  return (
    <>
      {lockReason ? (
        <p className={styles.help} role="status" id={LOCK_REASON_ID} data-lock-reason>
          {lockReason}
        </p>
      ) : null}
      <NodeCallouts step={step} marks={callouts(member, operation)}>
        <Button variant="quiet" size="compact" onClick={discard} disabled={locked} aria-describedby={locked ? LOCK_REASON_ID : undefined} data-discard-edit>
          Discard edit
        </Button>
      </NodeCallouts>

      <Held inert={inert} locked={locked}>
        {operation && operation.inputs.length > 0 ? (
          <PanelPart name="Inputs">
            {operation.inputs.map((input) => {
              const current = typeof values[input.name] === "string" ? (values[input.name] as string) : "";
              const options = pickerOptions({ to: member, port: input.name, graph, operations, tables });
              // What stands under the input: the link rules' own word on what it reads, else the server's.
              const unfit = currentOption(current, options)?.reason;
              const inputWrong = unfit ? `Not accepted: ${unfit}` : (refusals[input.name] ?? null);
              return (
                <div key={input.name} className={styles.sec}>
                  <FieldLabel htmlFor={`input-${input.name}`}>
                    {input.label}{unsaved(input.name)}
                  </FieldLabel>
                  <div className={styles.inputPick}>
                    <InputPicker
                      id={`input-${input.name}`}
                      name={input.name}
                      label={input.label}
                      current={current || null}
                      options={options}
                      disabled={inert}
                      disabledReason={inertReason}
                      problemId={inputWrong && `input-${input.name}-problem`}
                      onPick={(value) => set(input.name, value ?? undefined, true)}
                    />
                    {current ? (
                      <IconButton
                        action={`Detach ${input.label}`}
                        icon={<XIcon />}
                        onClick={() => set(input.name, undefined, true)}
                        data-detach={input.name}
                      />
                    ) : null}
                  </div>
                  <FieldMessage id={`input-${input.name}-problem`} polite className={styles.atField} data-refusal={input.name}>
                    {inputWrong}
                  </FieldMessage>
                  {input.description ? <p className={styles.help}>{helpLine(input.description)}</p> : null}
                </div>
              );
            })}
          </PanelPart>
        ) : null}

        {member.sql ? (
          <PanelPart name="Reads" count={step.reads.length}>
            {step.reads.length ? <ReadsChips reads={step.reads} /> : <p className={styles.help}>Nothing yet.</p>}
            <p className={styles.help}>Taken from the query. Change the query to read something else.</p>
          </PanelPart>
        ) : null}

        {operation ? (
          <PanelPart name="Parameters">
            {unproducedInputs.map((n) => (
              <p key={n} className={styles.help}>
                Columns of {n} come after its node runs.
              </p>
            ))}
            {operation.parameters
              .filter((p) => p.name !== "name" && parameterRelevant(p, values))
              .map((parameter) => (
                <div key={parameter.name}>
                  <ParameterRow
                    parameter={parameter}
                    value={values[parameter.name]}
                    accepted={effective}
                    ofInputTable={tableFor(parameter)}
                    inputChosen={Boolean(inputOf(parameter))}
                    refusal={refusals[parameter.name]}
                    mark={unsaved(parameter.name)}
                    onChange={(value) => {
                      const next = { ...values, [parameter.name]: value };
                      const valid = outOfBounds(operation, next).length === 0;
                      set(parameter.name, value, valid);
                    }}
                  />
                </div>
              ))}
            {operation.parameters.filter((p) => p.name !== "name").length === 0 ? <p className={styles.help}>Nothing to set.</p> : null}
          </PanelPart>
        ) : null}
      </Held>

      <PanelPart name="Output">
        <Held inert={inert} locked={locked}>
          <div className={styles.sec}>
            <FieldLabel htmlFor="output-name">
              Table name{unsaved("name")}
            </FieldLabel>
            <TextInput
              {...fieldError(nameWrong, "output-name-problem")}
              tier="place"
              id="output-name"
              className={styles.nameInput}
              data-param="name"
              value={typedName}
              accepted={typeof effective.name === "string" ? effective.name : ""}
              disabled={produced}
              onChange={(e) => {
                const typed = e.target.value;
                const holder = graph.members.find(
                  (m) => m.kind === "node" && m.id !== member.id && normalName(m.outputName) === normalName(registeredName(typed || "x")),
                );
                const ok = nameProblem(typed, tableTaken) === null && !(holder && typed.trim() !== "");
                set("name", typed, ok);
              }}
            />
            <FieldMessage id="output-name-problem" polite className={styles.atField} data-name-problem>
              {nameWrong}
            </FieldMessage>
            {produced ? <p className={styles.help}>The table keeps its name after the first run.</p> : null}
            {!produced && !nameIssue && typedName && registeredName(typedName) !== typedName.trim() ? (
              <p className={styles.help}>Registered as <span className={styles.registered}>{registeredName(typedName)}</span>.</p>
            ) : null}
          </div>
        </Held>

        {/* The facts and the map door stand between the inert parts:
            the action changes a map, never the node. */}
        {produced ? <OutputFacts step={step} outputName={member.outputName} table={producedTable} /> : <CopyWords step={step} />}

        <Held inert={inert} locked={locked}>
          <div className={styles.sec} data-preview>
            <h4 className={styles.fieldName}>{produced ? "Next run" : "Preview"}</h4>
            {!complete ? (
              <p className={styles.help} data-preview-blocked>
                {missing.length
                  ? `Choose ${missing.join(", ")}.`
                  : invalid.length
                    ? `Fix the ${invalid.join(" and the ")} first.`
                    : nameIssue
                      ? "Fix the name first."
                      : ""}
              </p>
            ) : waitingOn ? (
              <p className={styles.help} data-preview-waiting>
                The preview comes after {waitingOn} is produced.
              </p>
            ) : gate.state === "checking" || gate.state === "waiting" ? (
              <p className={styles.help} role="status" data-preview-checking>
                Checking what this will produce…
              </p>
            ) : gate.state === "refused" ? (
              <div className={styles.problem} role="alert" data-preview-refusal>
                <EngineWords text={gate.message} />
              </div>
            ) : gate.state === "unanswered" ? (
              <p className={styles.problem} role="alert" data-preview-unanswered>
                {gate.message}
              </p>
            ) : (
              <>
                <p className={styles.previewLine} role="status" data-preview-line>
                  <MakesLine made={gate.preview} />
                </p>
                {gate.preview.warnings.map((w) => (
                  <p key={w} className={styles.previewWarning} role="status" data-preview-warning>
                    {w}
                  </p>
                ))}
              </>
            )}
            {!complete && expected !== "unknown" ? (
              <p className={styles.help}>Geometry: {expected === "none" ? "none, a table" : expected}.</p>
            ) : null}
          </div>
        </Held>
      </PanelPart>

      <div className={styles.btnRow}>
        {unsettled ? (
          <p className={styles.help} data-remove-withheld>
            It is part of the run in flight. It can be removed once it settles.
          </p>
        ) : lockReason ? (
          <p className={styles.help} data-remove-withheld>
            {lockReason}
          </p>
        ) : (
          <Button variant="quiet" size="compact" className={styles.removeBtn} onClick={() => onRemove(member)} data-remove-node>
            Remove node
          </Button>
        )}
      </div>
    </>
  );
}

function withoutName(parameters: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(parameters).filter(([k]) => k !== "name"));
}
