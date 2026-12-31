import { currentTrustedOperation } from "@/lib/trusted-operation";
import { ApiError } from "@/lib/api/errors";
import type { AccountScope } from "@/lib/auth/scope";
import { filterRefs, listRefs, styleRefs, vizRefs, widgetRefs, type ColumnRef } from "@/lib/column-validation";
import { inspectLayerGeometry } from "@/lib/layer-geometry";
import { dataSize } from "@/lib/layer-render-copy";
import { assertWritableRefs } from "@/lib/layer-write-refs";
import { compileOperation } from "@/lib/operations/compile";
import { dryRun } from "@/lib/operations/materialize";
import { stepReads } from "@/lib/operations/step-reads";
import { boundedEvaluation } from "@/lib/query/bounded";
import type { EvaluationContext, TemplateHome } from "@/lib/query/context";
import { DatasetUnavailable } from "@/lib/query/engine-message";
import { isAggregated } from "@/lib/viz";
import type { AdmittedTemplate } from "./admission";
import { templateMapEvaluation, templateStepEvaluation } from "./home";
import { plainReferenceProblem } from "./plain-references";
import { preserveTemplateResourceRefusal, refuse } from "./refusals";
import { drawnFeatures, templateLayerRender, templateRenderBytes, templateRenderCap } from "./render-cap";
import { templateMapLayers } from "./map-read";

/**
 * The second stage of a template's admission: its documents against its
 * own data, through the engine and the template's home, writing nothing.
 *
 * Each step compiles as a run would compile it, in the evaluation of a run
 * at its turn: its inputs and its SQL bind to the template's datasets and
 * the results of the steps before it, and to nothing else, what it
 * reads is what the facts' step list says, the list a card draws the
 * graph from, and its SQL names them as plain table references only
 * (plain-references.ts), as each layer's does. Then each layer
 * of the map draws a geometry from its SQL, and every column its style,
 * look, filters, tooltip, pop-up and published fields name, and every
 * column its widgets and the timeline read, is in its result, by the layer
 * and map writes' own checks, and draws within the defaults of the render
 * cap and of Bytes drawn per layer, rendered as its view will render it
 * (`render-cap.ts`). The home holds the version's datasets and
 * bundled results and nothing of anyone's, so a reference to a person's
 * dataset, or another template's, binds nothing: that is the reference
 * refusal. Anything else the roads refuse is the invalid refusal, with the
 * road's own sentence.
 *
 * Runs after the first stage, and after the datasets were read through the
 * upload's reader, since it reads them.
 */

/** What an author does about a layer that is too much to draw. */
const DRAW_LESS = "Group its data into cells, or take a part of it.";

function outside(where: string, written: string): never {
  return refuse("template_reference_outside", `${where} names "${written}", which is not a table of the template or a result of an earlier step.`);
}

/** A road's refusal, worded for where it came from in the template. A
 * timeout, the memory budget or a departed caller is the evaluation's own
 * outcome and passes as it is. */
async function underRoad<T>(where: string, work: () => Promise<T>): Promise<T> {
  try {
    currentTrustedOperation()?.enterStage("template validation");
    const value = await work();
    currentTrustedOperation()?.assertCanCommit();
    return value;
  } catch (error) {
    preserveTemplateResourceRefusal(error);
    if (error instanceof DatasetUnavailable) outside(where, error.written);
    if (error instanceof ApiError) refuse("template_invalid", `${where}: ${error.message}`);
    throw error;
  }
}

const named = (reads: readonly string[]) => (reads.length === 0 ? "nothing" : reads.join(", "));

/** Every name a template's SQL may read: its datasets and its steps'
 * results, lower-cased. */
function membersOf(admitted: AdmittedTemplate): Set<string> {
  return new Set([
    ...admitted.datasets.map((d) => d.name.toLowerCase()),
    ...(admitted.workflow?.steps ?? []).map((s) => s.output.toLowerCase()),
  ]);
}

/** A text naming the template's own datasets or results other than as
 * plain table references is refused, naming where. */
async function plainReferencesOnly(
  evaluation: EvaluationContext,
  where: string,
  sql: string,
  members: ReadonlySet<string>,
  signal?: AbortSignal,
): Promise<void> {
  const problem = await underRoad(where, () =>
    boundedEvaluation((conn) => plainReferenceProblem(conn, sql, members, where), { scope: evaluation, signal, again: true }));
  if (problem) refuse("template_invalid", problem);
}

/** What the facts say a step reads, for its card's graph, is what it
 * reads: the same names, whatever their order. */
function readsAgree(admitted: AdmittedTemplate, ordinal: number, reads: readonly string[]): void {
  const said = [...new Set(admitted.facts.steps?.[ordinal]?.reads ?? [])].sort();
  const read = [...new Set(reads)].sort();
  if (said.join("\n") !== read.join("\n")) {
    const step = admitted.workflow!.steps[ordinal];
    refuse("template_invalid", `The facts list step ${ordinal + 1} ("${step.id}") as reading ${named(said)}; the workflow's step reads ${named(read)}.`);
  }
}

async function admitSteps(scope: AccountScope, admitted: AdmittedTemplate, home: TemplateHome, signal?: AbortSignal): Promise<void> {
  const steps = admitted.workflow?.steps ?? [];
  const datasets = new Set(admitted.datasets.map((d) => d.name.toLowerCase()));
  for (const [ordinal, step] of steps.entries()) {
    const where = `The workflow's step ${ordinal + 1}`;
    const evaluation = templateStepEvaluation(scope, home, ordinal);
    const earlier = new Set(steps.slice(0, ordinal).map((s) => s.output.toLowerCase()));
    const reads = await underRoad(where, () => stepReads(evaluation, { operation: step.operation, parameters: step.parameters, proposedParameters: null }));
    for (const read of reads) {
      if (!datasets.has(read) && !earlier.has(read)) outside(where, read);
    }
    if (typeof step.parameters.sql === "string") await plainReferencesOnly(evaluation, where, step.parameters.sql, membersOf(admitted), signal);
    readsAgree(admitted, ordinal, reads);
    const compiled = await underRoad(where, () => compileOperation(scope, step.operation, step.parameters, { evaluation }));
    if (compiled.prepare) refuse("template_invalid", `${where} needs work before it has a query, which a template's steps never do.`);
    if (compiled.sql) await underRoad(where, () => dryRun(evaluation, compiled.sql, signal, step.operation));
  }
}

async function admitLayers(scope: AccountScope, admitted: AdmittedTemplate, home: TemplateHome, signal?: AbortSignal): Promise<void> {
  const { map } = admitted;
  const evaluation = templateMapEvaluation(scope, home);
  // The layers as the version's view will render them, under its ids.
  const viewed = templateMapLayers(home.template, home.version, map, { createdAt: "", updatedAt: "" });
  const context = { timeline: viewed.timeline, widgets: viewed.widgets };
  for (const [i, layer] of map.layers.entries()) {
    const where = `The map's layer ${i + 1} ("${layer.name}")`;
    await underRoad(where, () => inspectLayerGeometry(evaluation, layer.sql, signal));
    await plainReferencesOnly(evaluation, where, layer.sql, membersOf(admitted), signal);
    const refs: ColumnRef[] = [
      ...styleRefs(layer.style),
      ...vizRefs(layer.viz),
      ...filterRefs(layer.filters),
      ...listRefs(layer.tooltip, "styling", "tooltip"),
      ...listRefs(layer.popup, "styling", "pop-up"),
      ...listRefs(layer.publishedFields, "filterable", "published fields"),
      ...map.widgets.filter((w) => w.layerId === layer.id).flatMap((w) => widgetRefs(w)),
      ...(map.timeline && map.timeline.layerId === layer.id
        ? [{ family: "filterable" as const, needs: "time" as const, name: map.timeline.field, channel: "timeline" }]
        : []),
    ];
    // An aggregated layer's cells are not labeled by a column. One that is
    // kept for its features is not a reference, as the layer write reads it.
    const read = isAggregated(layer.viz) ? refs.filter((ref) => ref.channel !== "label") : refs;
    await underRoad(where, () => assertWritableRefs(evaluation, read, [], layer.sql, layer.viz, signal));
    const cap = templateRenderCap();
    const docked = map.timeline && map.timeline.layerId === layer.id ? map.timeline.field : null;
    const drawn = await underRoad(where, () => drawnFeatures(evaluation, layer, docked, cap, signal));
    if (drawn > cap) {
      refuse("template_invalid", `${where} draws ${drawn.toLocaleString()} features, and a layer of a template draws at most ${cap.toLocaleString()}. ` + DRAW_LESS);
    }
    const render = await underRoad(where, () => templateLayerRender(evaluation, viewed.layers[i], context, signal));
    if (render.error?.code === "render_bytes_exceeded") {
      refuse("template_invalid", `${where} takes more than the ${dataSize(templateRenderBytes())} that a layer of a template may take to draw. ` + DRAW_LESS);
    }
    if (render.error) refuse("template_invalid", `${where}: ${render.error.message}`);
  }
}

/**
 * Admit a version's documents against its data, or refuse it with a coded
 * refusal naming the first fault. `home` is the version's home prepared
 * over the folder being admitted.
 */
export async function admitTemplateBindings(
  scope: AccountScope,
  admitted: AdmittedTemplate,
  home: TemplateHome,
  signal?: AbortSignal,
): Promise<void> {
  signal = currentTrustedOperation()?.signal ?? signal;
  await admitSteps(scope, admitted, home, signal);
  await admitLayers(scope, admitted, home, signal);
}
