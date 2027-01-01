"use client";

import { useEffect, useRef, useState } from "react";
import type { OperationDef } from "@/lib/operations/catalog";
import type { Layer } from "@/lib/metadata/maps";
import { ToolsIcon } from "../../ui/operation-icons";
import { FaceBody, FaceHeader, type FaceMark } from "./FaceHeader";
import { OperationPicker } from "./OperationPicker";
import { ParameterForm, type AuthoredStep } from "./ParameterForm";
import { SuccessFace, type RunSuccess } from "./SuccessFace";
import { geometryClassOf } from "./derived-tables";
import { suggestedOperations, tablesNamedIn } from "./operation-form";
import { toolDrafts, type ToolForm } from "./tool-drafts";
import type { AuthorStepPort } from "./use-author-step";
import { useOperations } from "./use-operations";
import type { RecipeDrawerState } from "./use-recipe-drawer";
import type { RecipesPort } from "./use-recipes";
import type { WorkspaceTablesPort } from "./use-workspace-tables";

/**
 * What is inside the drawer, and which of its three faces is showing.
 *
 * The three are the catalog, a tool's form, and a finished run's success
 * face — with the catalog as the opening face from both doors, suggestions
 * first from the layer door. They are **exclusive by construction** rather
 * than by careful hiding, so two of them cannot both be true. The chain
 * face left with the one-step pivot; the invisible recipe underneath is
 * machinery, and nothing here renders it.
 *
 * **Dismissing never confirms, and loses nothing.** No unsaved-edit guard
 * exists anywhere in this module: what was filled in, and a run that goes
 * on, are kept outside it (tool-drafts.ts) and shown at the next opening.
 */
type Face =
  | { kind: "picking" }
  /** `from` is the layer the form was opened from, and `kept` what was in it
   * before; `nth` tells one that starts fresh from the one before it. */
  | { kind: "authoring"; operation: OperationDef; from: string | null; kept: ToolForm | null; nth: number }
  | { kind: "success"; made: RunSuccess; mark?: FaceMark };

/** The glyph the header draws before a tool's name: the catalog's
 * own mark for the operation, in its group's hue. */
const markOf = (operation: OperationDef): FaceMark => ({
  symbol: operation.symbol,
  group: operation.group,
});

export function DrawerContents({
  state,
  recipes,
  tables,
  mapId,
  authoring,
  layers,
  onFreshAction,
  onDone,
  onLayerMade,
}: {
  state: RecipeDrawerState;
  recipes: RecipesPort;
  tables: WorkspaceTablesPort;
  /** The map being built — the sketches group and the kept forms need it. */
  mapId: string;
  /** Authoring lives above this component so the host's settle sees it. */
  authoring: AuthorStepPort;
  layers: Layer[];
  /** Start a fresh action — the success face's Run another tool. */
  onFreshAction?: () => void;
  /** The drawer's own dismissal — the success face's Done, and the
   * catalog's cancel: the catalog is the base face, so backing out of it
   * is leaving the drawer. */
  onDone?: () => void;
  /** A run created this layer; the builder selects it. */
  onLayerMade?: (layerId: string) => void;
}) {
  const drafts = toolDrafts(mapId);
  const authoringFace = (operation: OperationDef, nth = 0): Face => {
    const kept = drafts.for(operation);
    return { kind: "authoring", operation, nth, kept, from: kept ? kept.originLayerId : state.originLayerId };
  };
  const [was] = useState(() => drafts.resume());
  const finished = was && "finished" in was ? was.finished : null;
  const left = was && "form" in was ? was.form : null;
  const [face, setFace] = useState<Face>(() =>
    finished ? { kind: "success", ...finished } : left?.operation ? authoringFace(left.operation) : { kind: "picking" });
  const { operations, error: catalogError } = useOperations();
  // A form from before this page opens once the catalog says what its tool takes.
  const [awaited, setAwaited] = useState(left && !left.operation ? left.tool : null);
  if (awaited !== null && operations) {
    setAwaited(null);
    const operation = operations.find(({ id, availability }) => id === awaited && availability?.available !== false);
    if (operation) setFace(authoringFace(operation));
  }
  /** How far the list was scrolled when a tool was picked from it. */
  const listPlace = useRef(0);
  // The end of a run belongs to the panel as it is now, whichever opening
  // the run was started in. A run that ends while it is closed waits.
  useEffect(() => drafts.opens((run) => setFace({ kind: "success", ...run }), finished), [drafts, finished]);

  const from = face.kind === "authoring" ? face.from : state.originLayerId;
  const originLayer = layers.find((l) => l.id === from) ?? null;

  /** What the door arrived from, so the catalog can lead with verbs that fit
   * the data rather than a list that ignores it. */
  const origin = (() => {
    const named = originLayer
      ? tablesNamedIn(originLayer.sql, tables.tables ?? [])
      : [];
    return named.length === 1
      ? { table: named[0].name, geometry: geometryClassOf(named[0]) }
      : null;
  })();

  const run = (step: AuthoredStep) => {
    // A form that comes back after a failed run joins the recipe that left.
    const target = drafts.of(step.operation)?.recipeId ?? state.recipeId;
    if (target) drafts.bind(step.form, target);
    // The face is the form's when Run is pressed; its operation names the
    // success header. Captured now — the completion outlives the render.
    const toolLabel = face.kind === "authoring" ? face.operation.label : "Tools";
    const mark = face.kind === "authoring" ? markOf(face.operation) : undefined;
    drafts.begins(step.form);
    void authoring
      .author({
        recipeId: target,
        recipe: (recipes.recipes ?? []).find((r) => r.id === target),
        recipeName: originLayer ? `Analysis of ${originLayer.name}` : "Recipe",
        tool: toolLabel,
        step,
        // Bound as soon as it exists, so a failure and a retry join the same
        // recipe instead of leaving an orphan behind.
        onRecipe: (id) => { drafts.bind(step.form, id); state.bindRecipe(id); },
      })
      .then((outcome) => {
        const shown = drafts.ends(step.form, outcome && {
          mark,
          made: {
            tool: toolLabel,
            table: outcome.output?.name ?? "",
            rows: outcome.rows,
            geometryType: outcome.geometryType,
            spatial: outcome.spatial,
            layerName: outcome.layerName,
            notice: outcome.notice,
            warnings: outcome.warnings,
            end: outcome.end,
          },
        });
        // The workspace reload in the hook's own settle delivers the layer;
        // selecting it is for a person who watched it being made.
        if (shown && outcome?.layerId) onLayerMade?.(outcome.layerId);
      });
  };

  if (face.kind === "success") {
    return (
      <>
        <FaceHeader title={face.made.tool} mark={face.mark} onDismiss={() => onDone?.()} />
        <FaceBody key="result">
          <SuccessFace
            made={face.made}
            onRunAnother={() => { drafts.leaves(); onFreshAction?.(); }}
            onDone={() => onDone?.()}
          />
        </FaceBody>
      </>
    );
  }

  if (face.kind === "authoring") {
    return (
      <>
        <FaceHeader
          title={face.operation.label}
          mark={markOf(face.operation)}
          onBack={() => {
            authoring.clearFailure();
            drafts.leaves();
            setFace({ kind: "picking" });
          }}
          onDismiss={() => onDone?.()}
        />
        <FaceBody key={`${face.operation.id} ${face.nth}`}>
          <ParameterForm
        operation={face.operation}
        tables={tables.tables ?? []}
        recipes={recipes.recipes ?? []}
        mapId={mapId}
        originLayer={
          originLayer
            ? {
                id: originLayer.id,
                name: originLayer.name,
                sql: originLayer.sql,
                filters: originLayer.filters,
              }
            : null
        }
            running={authoring.running}
            failure={authoring.failure}
            kept={face.kept}
            onKeep={(form) => drafts.keep(face.operation, face.from, form)}
            onStartFresh={() => {
              const kept = drafts.of(face.operation.id);
              if (kept) drafts.drop(kept.form);
              authoring.clearFailure();
              setFace(authoringFace(face.operation, face.nth + 1));
            }}
            onRun={run}
          />
        </FaceBody>
      </>
    );
  }

  return (
    <>
      <FaceHeader title="Tools" emblem={<ToolsIcon />} onDismiss={() => onDone?.()} />
      <FaceBody key="list" placeRef={listPlace}>
        <OperationPicker
        operations={operations}
        error={catalogError ?? tables.error}
        suggestions={suggestedOperations(operations ?? [], origin?.geometry ?? null)}
        suggestedFor={origin?.table ?? null}
          onPick={(operation) => setFace(authoringFace(operation))}
        />
      </FaceBody>
    </>
  );
}

/** What the door pre-fills, exported for the tests that assert it. */
export { tablesNamedIn };
