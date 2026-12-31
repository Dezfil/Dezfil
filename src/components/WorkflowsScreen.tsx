"use client";

import { LastChanged } from "./sharing/LastChanged";
import { editHeaders } from "@/lib/edit-basis";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { readApiError, readRecipes } from "./api";
import { readList } from "./read-failure";
import { useOperations } from "./builder/drawer/use-operations";
import {
  IconDuplicate,
  IconFolderPlus,
  IconGrid,
  IconList,
  IconSearch,
  IconWorkflow,
  MapPlaceholder,
} from "./gallery-icons";
import { CardDelete } from "./CardDelete";
import { untilViewSettled, useViewPrefs } from "./use-view-prefs";
import { describedByTag, ProjectTag } from "./ProjectTag";
import { ScopeFilter } from "./scope/ScopeFilter";
import { ListCount, ListHeading } from "./ListHeading";
import { headingLine, inScope, pickedProject, scopeKey, scopeOfRow, scopeRows, tileSubLine } from "./scope/model";
import { useProjectScope } from "./scope/use-scope";
import { useScopeWorld } from "./scope/use-scope-world";
import { WorkflowStatusChip } from "./WorkflowStatusChip";
import { ListArea } from "./ui/ListArea";
import { listShown, scopeAt } from "./list-states";
import { NewWorkflowDialog } from "./NewWorkflowDialog";
import { ErrorNote } from "./ui/ErrorNote";
import { FieldBox, Select } from "./ui/Field";
import { AddToProjectDialog } from "./projects/AddToProjectDialog";
import { afterChange, projectsOf, takeOutPlaces } from "./projects/take-out-model";
import { TakeOutButton, useTakeOut } from "./projects/use-take-out";
import { actionLabel } from "./projects/add-model";
import { PlusIcon } from "./ui/icons";
import { WorkflowThumb } from "./WorkflowThumb";
import { OwnerPill } from "./sharing/PeopleMarks";
import { ownedByOther } from "./sharing/people";
import { useSignedInSqlName } from "./sharing/signed-in";
import { useProjectPeopleNow, type PeopleRead } from "./sharing/use-project-people";
import { isOwn, placeIn } from "./map-deletion";
import {
  deleteWords,
  matchesQuery,
  nodeWord,
  passesFilter,
  sortWorkflows,
  sourceWord,
  WORKFLOW_SORTS,
  type WorkflowListing,
  type WorkflowsFilter,
  type WorkflowsSort,
} from "./workflow-model";
import gallery from "./gallery.module.css";
import styles from "./WorkflowsScreen.module.css";

/**
 * The workflows list: the Maps gallery, card for card, over the recipes
 * whose origin is *workflow*. Every fact on a card — the status, the counts,
 * the graph's reads — is the API's; the page renders and never classifies.
 */


const LOADING: PeopleRead = { status: "loading" };

const fetchWorkflows = () => readRecipes("workflow");

/** The scoped listing keeps the workflow origin composed (a
 * filed builder-origin recipe must change neither counts nor results). */
function fetchWorkflowsScoped(param: string): Promise<WorkflowListing[]> {
  const address = `/api/recipes?origin=workflow&project=${encodeURIComponent(param)}`;
  return readList("load the workflows", address, "recipes", { cache: "no-store" });
}

export function WorkflowsScreen() {
  const router = useRouter();
  // Someone else's workflow is marked with its owner; filing and deleting
  // stay theirs.
  const me = useSignedInSqlName();
  const othersOwner = (w: WorkflowListing) =>
    ownedByOther(w.owner, me) ? w.owner : null;
  const { scope, setScope } = useProjectScope();
  const {
    state: listState,
    known,
    retry,
    mutate,
    refresh,
  } = useScopeWorld<WorkflowListing>({
    kind: "workflows",
    scope,
    fetchUnscoped: fetchWorkflows,
    fetchScoped: fetchWorkflowsScoped,
  });
  const world = listState.status === "ready" ? listState.value : null;
  const workflows = world?.scoped ?? null;
  const { operations } = useOperations();
  const groupOf = useCallback(
    (operation: string) =>
      operations?.find((o) => o.id === operation)?.group ?? null,
    [operations],
  );
  const [actionError, setActionError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<WorkflowsFilter>("all");
  const { view, sort, settled, setView, setSort } = useViewPrefs<WorkflowsSort>(
    "workflows",
    "edited",
    WORKFLOW_SORTS,
  );
  const [busyId, setBusyId] = useState<string | null>(null);
  // Filing: the same dialog Maps opens, over a workflow.
  const [filing, setFiling] = useState<WorkflowListing | null>(null);
  const [filedNote, setFiledNote] = useState<string | null>(null);
  // Who else loses a workflow is asked when the question of its deletion opens.
  const [asking, setAsking] = useState<string | null>(null);
  const people = useProjectPeopleNow(
    useMemo(() => (known.projects ?? []).filter((p) => p.id === asking && isOwn(p)).map((p) => p.id), [known.projects, asking]),
  );
  // Creation lives in the shared name dialog.
  const [naming, setNaming] = useState(false);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  // "/" focuses search — unless the user is already typing somewhere.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return;
      e.preventDefault();
      searchRef.current?.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const reload = useCallback(async () => {
    // The scope-aware quiet re-read keeps results and counts coherent.
    await refresh();
  }, [refresh]);
  const takeOut = useTakeOut({
    landing: titleRef,
    whereNow: ({ id }) => {
      const at = world?.all.find((w) => w.id === id);
      return at && projectsOf(at);
    },
    onMoved: ({ id }, change) => {
      setFiledNote(null);
      if (change) mutate((w) => ({
        ...w,
        all: afterChange(w.all, id, change, me),
        scoped: afterChange(w.scoped, id, change, me).filter((x) => inScope(scope, projectsOf(x), w.projects)),
      }));
      return reload().then(() => true, () => false);
    },
  });
  const placesOf = (w: WorkflowListing) => takeOutPlaces({ owner: w.owner, projectIds: projectsOf(w) }, me, known.projects);
  const subjectOf = (w: WorkflowListing) => ({ kind: "workflow", id: w.id, name: w.name, owner: othersOwner(w) }) as const;

  const duplicateWorkflow = useCallback(
    async (id: string) => {
      setBusyId(id);
      try {
        const response = await fetch(`/api/recipes/${id}/duplicate`, {
          method: "POST",
        });
        if (!response.ok) throw new Error(await readApiError(response));
        await reload();
        setActionError(null);
      } catch (e) {
        setActionError(
          e instanceof Error
            ? e.message
            : "The workflow couldn't be duplicated.",
        );
      } finally {
        setBusyId(null);
      }
    },
    [reload],
  );

  const deleteWorkflow = useCallback(
    async (item: WorkflowListing) => {
      const { id } = item;
      setBusyId(id);
      try {
        const response = await fetch(`/api/recipes/${id}`, {
          method: "DELETE",
          headers: item.editRevision ? editHeaders({ editRevision: item.editRevision }) : undefined,
        });
        if (!response.ok) throw new Error(await readApiError(response));
        await reload();
        setActionError(null);
      } catch (e) {
        setActionError(
          e instanceof Error ? e.message : "The workflow couldn't be deleted.",
        );
      } finally {
        setBusyId(null);
      }
    },
    [reload],
  );

  const counts = useMemo(() => {
    if (!workflows) return null;
    return {
      all: workflows.length,
      attention: workflows.filter((w) => passesFilter(w, "attention")).length,
      never: workflows.filter((w) => passesFilter(w, "never")).length,
    };
  }, [workflows]);

  const shown = useMemo(() => {
    if (!workflows) return null;
    return sortWorkflows(
      workflows.filter(
        (w) => passesFilter(w, filter) && matchesQuery(w, query),
      ),
      sort,
    );
  }, [workflows, filter, query, sort]);

  const open = (id: string) => router.push(`/workflows/${id}`);

  // The card and the list row are themselves what opens a workflow, so the
  // actions carry no second control that does the same.
  const quickActions = (w: WorkflowListing, rowStyle: string) => {
    const mine = othersOwner(w) === null;
    const place = mine ? placeIn(w.projectId, known.projects ?? [], (id) => people.get(id) ?? LOADING) : null;
    const words = deleteWords(w.summary.liveOutputs, place);
    return (
      <span className={rowStyle}>
        {mine && (
          <button
            data-hint={actionLabel("workflow", !!w.projectId)}
            aria-label={`${actionLabel("workflow", !!w.projectId)}: ${w.name}`}
            onClick={(e) => {
              e.stopPropagation();
              setFiling(w);
            }}
          >
            <IconFolderPlus />
          </button>
        )}
        <TakeOutButton name={w.name} places={placesOf(w)} onAsk={() => takeOut.ask(subjectOf(w), placesOf(w))} />
        <button
          data-hint="Duplicate"
          aria-label={`Duplicate ${w.name}`}
          disabled={busyId === w.id}
          onClick={(e) => {
            e.stopPropagation();
            void duplicateWorkflow(w.id);
          }}
        >
          <IconDuplicate />
        </button>
        {mine && (
          <CardDelete
            label={`Delete ${w.name}`}
            armedLabel={`Confirm deleting ${w.name}${words.loses ? `. ${words.loses}` : ""}`}
            hint="Delete workflow"
            armedHint={words.hint}
            question={words.question}
            disabled={busyId === w.id}
            onArmed={(armed) => setAsking((now) => (armed ? w.projectId : now === w.projectId ? null : now))}
            onConfirm={() => deleteWorkflow(w)}
          />
        )}
      </span>
    );
  };

  const newTile = (
    <button
      className={gallery.ghost}
      onClick={() => setNaming(true)}
    >
      <span className={gallery.plus}>
        <PlusIcon />
      </span>
      <b>New workflow</b>
      <small>
        {tileSubLine(
          "workflow",
          scope,
          scope.kind === "project"
                  ? (world?.projects.find((x) => x.id === scope.id)?.name ?? null)
                  : null,
        )}
      </small>
    </button>
  );

  const place = listShown("workflows", {
    read: untilViewSettled(listState, settled),
    held: workflows?.length ?? 0,
    left: shown?.length ?? 0,
    query,
    chip: filter !== "all",
    scope: scopeAt(scope, known),
  });

  return (
    <div className={styles.screen}>
      {/* The one heading. A pending or refused scope must not quietly
          create unfiled: creation waits for a ready world. */}
      <ListHeading
        title="Workflows"
        titleRef={titleRef}
        line={world ? headingLine(scope, pickedProject(scope, world.projects)?.name ?? null, world.scoped.length) : null}
        holdLine={scope.kind !== "all"}
        action={{
          label: "New workflow",
          onClick: () => setNaming(true),
          disabled: !world,
          away: place.is === "empty",
        }}
      />

      {filedNote && (
        <div className={gallery.notice} role="status">
          {filedNote}
        </div>
      )}
      {takeOut.note}
      {takeOut.question}
      {filing && (
        <AddToProjectDialog
          subject={{
            kind: "workflow",
            id: filing.id,
            name: filing.name,
            projectId: filing.projectId,
            editRevision: filing.editRevision,
          }}
          onClose={() => setFiling(null)}
          onTakeOut={(places) => {
            setFiling(null);
            takeOut.ask(subjectOf(filing), places);
          }}
          onDone={({ projectId, projectName }) => {
            const workflowId = filing.id;
            const moved = !!filing.projectId;
            setFiling(null);
            // The immediate truth (the rule the Maps screen keeps): the
            // workflow's own fact changes and a scope that no longer
            // holds it loses it, before the reconciling read answers —
            // and whether or not it does.
            mutate((w) => ({
              ...w,
              projects: w.projects.some((p) => p.id === projectId)
                ? w.projects
                : [{ id: projectId, name: projectName }, ...w.projects],
              all: w.all.map((x) =>
                x.id === workflowId ? { ...x, projectId } : x,
              ),
              scoped:
                scope.kind === "all"
                  ? w.scoped.map((x) =>
                      x.id === workflowId ? { ...x, projectId } : x,
                    )
                  : w.scoped.filter((x) => x.id !== workflowId),
            }));
            setFiledNote(
              `${filing.name} ${moved ? "moved" : "added"} to ${projectName}.`,
            );
            // Reconcile counts and the directory quietly.
            void reload().catch(() => {});
          }}
        />
      )}
      {actionError && (
        <ErrorNote
          message={actionError}
          onDismiss={() => setActionError(null)}
        />
      )}

      <div className={gallery.toolbar}>
        <ScopeFilter
          rows={scopeRows(known.all, known.projects, (w) => (w.projectId ? [w.projectId] : []))}
          scope={scope}
          onPick={(id) => setScope(scopeOfRow(id))}
        />
        <FieldBox as="label" className={gallery.search}>
          <IconSearch />
          <input
            ref={searchRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search workflows…"
            aria-label="Search workflows"
          />
          <kbd>/</kbd>
        </FieldBox>
        <div
          className={gallery.chips}
          role="group"
          aria-label="Filter workflows"
        >
          {(
            [
              ["all", "All"],
              ["attention", "Needs attention"],
              ["never", "Never run"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              className={gallery.filterChip}
              data-on={filter === key || undefined}
              onClick={() => setFilter(key)}
            >
              {label}
              {/* Counts appear only once the list has resolved. */}
              {counts && (
                <span className={gallery.chipCount}> · {counts[key]}</span>
              )}
            </button>
          ))}
        </div>
        <div className={gallery.tail}>
          <ListCount left={shown?.length ?? 0} held={world?.scoped.length ?? 0} />
          <label className={gallery.sort}>
            Sort
            <Select
              tier="place"
              className={gallery.sortPick}
              value={sort}
              onChange={(e) => setSort(e.target.value as WorkflowsSort)}
              aria-label="Sort workflows"
            >
              <option value="edited">Recently changed</option>
              <option value="created">Recently created</option>
              <option value="name">Name A–Z</option>
            </Select>
          </label>
          <div className={gallery.viewToggle} role="group" aria-label="View">
            <button
              data-on={(settled && view === "grid") || undefined}
              data-hint="Grid view"
              aria-label="Grid view"
              onClick={() => setView("grid")}
            >
              <IconGrid />
            </button>
            <button
              data-on={(settled && view === "list") || undefined}
              data-hint="List view"
              aria-label="List view"
              onClick={() => setView("list")}
            >
              <IconList />
            </button>
          </div>
        </div>
      </div>

      <div className={gallery.scroller}>
        <ListArea
          shown={place}
          of={scopeKey(scope)}
          icon={<IconWorkflow />}
          title={titleRef}
          search={searchRef}
          onAdd={() => setNaming(true)}
          onAll={() => {
            setQuery("");
            setFilter("all");
            setScope({ kind: "all" });
          }}
          onAgain={retry}
          onClear={() => {
            setQuery("");
            setFilter("all");
          }}
        >
          {() => (
            <>
              {shown && view === "grid" && (
                <div className={gallery.grid}>
                  {newTile}
                  {shown.map((w, i) => (
                    <article
                      key={w.id}
                      className={gallery.card}
                      style={{
                        animationDelay: `${Math.min(45 + i * 45, 380)}ms`,
                      }}
                    >
                      <div
                        role="link"
                        tabIndex={0}
                        aria-label={`Open ${w.name}`}
                        aria-describedby={describedByTag(w, world?.projects ?? [])}
                        className={gallery.cardLink}
                        onClick={() => open(w.id)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") open(w.id);
                        }}
                      >
                        <div className={gallery.strip} style={{ height: 148 }}>
                          {/* No nodes, no graph to draw: the chart paper
                              alone. */}
                          {w.steps.length > 0 ? (
                            <WorkflowThumb steps={w.steps} groupOf={groupOf} />
                          ) : (
                            <MapPlaceholder />
                          )}
                          <span className={gallery.overlay}>
                            <b>
                              <span className={gallery.num}>
                                {w.summary.nodes}
                              </span>{" "}
                              {nodeWord(w.summary.nodes)}
                              {w.summary.sources > 0 && (
                                <>
                                  {" · "}
                                  <span className={gallery.num}>
                                    {w.summary.sources}
                                  </span>{" "}
                                  {sourceWord(w.summary.sources)}
                                </>
                              )}
                            </b>
                          </span>
                        </div>
                        <div className={gallery.cardBody}>
                          <div className={gallery.cardTop}>
                            <span className={gallery.cardName}>{w.name}</span>
                            <span className={gallery.cardWhen}>
                              <LastChanged value={w} />
                            </span>
                          </div>
                          <div className={gallery.cardChipsLine}>
                            <WorkflowStatusChip summary={w.summary} />
                            <ProjectTag
                              itemId={w.id}
                              projectId={w.projectId}
                              projects={world?.projects ?? []}
                              noun="workflow"
                            />
                          </div>
                        </div>
                      </div>
                      {othersOwner(w) && (
                        <OwnerPill owner={othersOwner(w)!} placement="corner" />
                      )}
                      {quickActions(w, gallery.acts)}
                    </article>
                  ))}
                </div>
              )}

              {shown && view === "list" && (
                <div className={gallery.listCard}>
                  <div className={gallery.listHead} aria-hidden>
                    <span className={gallery.colThumb} />
                    <span className={gallery.colName}>Workflow</span>
                    <span className={gallery.colMeta}>Nodes</span>
                    <span className={gallery.colState}>Status</span>
                    <span className={gallery.colWhen}>Last changed</span>
                    <span className={gallery.colActs} />
                  </div>
                  {shown.map((w) => (
                    <div key={w.id} className={styles.listRowWrap}>
                      <button
                        className={gallery.listRow}
                        onClick={() => open(w.id)}
                        aria-label={`Open ${w.name}`}
                      >
                        <span
                          className={`${gallery.colThumb} ${gallery.rowThumb}`}
                        >
                          {w.steps.length > 0 ? (
                            <WorkflowThumb
                              steps={w.steps}
                              groupOf={groupOf}
                              compact
                            />
                          ) : (
                            <MapPlaceholder />
                          )}
                        </span>
                        <span className={gallery.colName}>
                          <span className={gallery.rowName}>{w.name}</span>
                          {othersOwner(w) && (
                            <OwnerPill owner={othersOwner(w)!} placement="inline" />
                          )}
                        </span>
                        <span className={gallery.colMeta}>
                          <span className={gallery.num}>{w.summary.nodes}</span>{" "}
                          {nodeWord(w.summary.nodes)}
                        </span>
                        <span className={gallery.colState}>
                          <WorkflowStatusChip summary={w.summary} />
                        </span>
                        <span className={`${gallery.colWhen} ${gallery.num} ${styles.when}`}>
                          <LastChanged value={w} />
                        </span>
                        <span className={gallery.colActs} />
                      </button>
                      <span className={styles.listRowActs}>
                        {quickActions(w, gallery.rowActs)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </ListArea>
      </div>

      {naming && (
        <NewWorkflowDialog
          projectId={scope.kind === "project" ? scope.id : null}
          onClose={() => setNaming(false)}
        />
      )}
    </div>
  );
}
