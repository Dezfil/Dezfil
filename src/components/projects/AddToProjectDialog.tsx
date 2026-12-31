"use client";

import { filingIntent, membershipBody } from "./filing-intent";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { readApiError, readRecipes } from "../api";
import { serverUnreachable } from "../failure-copy";
import { GeometryIcon, geometryKind } from "../gallery-icons";
import type { PersonLabel } from "../sharing/people";
import { listNames } from "../sharing/share-model";
import { useProjectPeopleNow } from "../sharing/use-project-people";
import { invalidateProjects } from "../shell/use-project-name";
import { NAME_LIMIT, tooLong } from "../name-limit";
import { fieldError, FieldMessage, TextInput } from "../ui/Field";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { ErrorNote } from "../ui/ErrorNote";
import { WarnIcon } from "../ui/icons";
import { Spinner } from "../Spinner";
import { TABLE_SOURCES } from "../table-source";
import { refusedFiling } from "./refused-filing";
import { AccessNote } from "./AccessNote";
import {
  CURRENT_WORD,
  READ_ONLY_WORD,
  accessLine,
  missingLayerLine,
  movesOutLine,
  placeWords,
  type Place,
} from "./access-model";
import {
  addable,
  dialogTitle,
  dialogTitleParts,
  footer,
  initialSelection,
  movesOnFiling,
  notInNote,
  producersOf,
  resolveEnter,
  searchRows,
  subjectCopy,
  type DependencyWire,
  type Destination,
  type FilingSelection,
  type FilingSubject,
} from "./add-model";
import { onlyTheyAdd } from "./not-yours";
import { takeOutPlaces, type TakeOutPlace } from "./take-out-model";
import { nameWithMark, reachedPlace, toldApart } from "./told-apart";
import { KindIcon } from "./ProjectPicture";
import styles from "./AddToProjectDialog.module.css";

/* The 14-A dialog: the picker
   over the checklist over the live footer. No destination is picked on
   open — it asks, it does not guess — and only the projects one may file
   into are offered, each with who is in it; one whose owner is deactivated
   is shown and cannot be picked. A line under them says who will see what
   is put in, and who will no longer. The checklist offers one's own
   datasets and, apart from them, the workflows of one's own that make them,
   each a box of its own; another person's dependency is listed as not one's
   to add. Submission is single-flight over the two shipped membership roads.
   The projects one's own subject is in stand over them, those one is not in
   (one left it or was removed from it) apart and without a name; each leads
   to the question whether it goes out of there. */


interface ProjectRowWire {
  id: string;
  name: string;
  /** The reader's role: an owner or an Editor may file there. */
  role?: "owner" | "editor" | "viewer";
  owner?: PersonLabel;
  /** Nothing can be filed there while its owner's account is deactivated. */
  ownerDeactivated?: boolean;
}

const isOwn = (p: ProjectRowWire) => p.role === undefined || p.role === "owner";
/** A project one may file one's own work into: one's own, or one where one
 * is an Editor. */
const mayFile = (p: ProjectRowWire) => isOwn(p) || p.role === "editor";

const NOTHING: FilingSelection = { datasets: new Set(), workflows: new Set() };

async function readJson<T>(path: string, doing: string): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, { cache: "no-store" });
  } catch {
    throw new Error(serverUnreachable(doing));
  }
  if (!response.ok) throw new Error(await readApiError(response));
  return (await response.json()) as T;
}

type Reads =
  | { status: "pending" }
  | { status: "failed"; error: string }
  | {
      status: "ready";
      deps: DependencyWire[];
      projects: ProjectRowWire[];
      /** Every project the reader is in, filing rights or not. */
      reached: Map<string, ProjectRowWire>;
      /** The project each workflow is in, for those that may go along. */
      workflowProjects: Map<string, string | null>;
    };

export function AddToProjectDialog({
  subject,
  onClose,
  onDone,
  onTakeOut,
}: {
  /** A map or, a workflow or a dataset. */
  subject: FilingSubject;
  onClose: () => void;
  /** Asks whether the subject goes out of one of these projects: the caller
   * puts that question in the place of this one. */
  onTakeOut: (places: TakeOutPlace[]) => void;
  /** The confirmed outcome: the destination's id and name, and what
   * moved, for the caller's own truth-keeping and statement. */
  onDone: (outcome: {
    projectId: string;
    projectName: string;
    datasetIds: string[];
    workflowIds: string[];
  }) => void;
}) {
  // Pending is DERIVED from the answer's attempt key, never written
  // synchronously in the effect (the house async structure).
  const [answered, setAnswered] = useState<{ attempt: number; reads: Reads }>({
    attempt: 0,
    reads: { status: "pending" },
  });
  const [attempt, setAttempt] = useState(1);
  const reads: Reads =
    answered.attempt === attempt ? answered.reads : { status: "pending" };
  const [checked, setChecked] = useState<FilingSelection>(NOTHING);
  const [destination, setDestination] = useState<Destination>(null);
  const [query, setQuery] = useState("");
  const [newName, setNewName] = useState("");
  const longId = useId();
  const [submitting, setSubmitting] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const inFlight = useRef(false);

  useEffect(() => {
    let cancelled = false;
    const mine = attempt;
    void (async () => {
      try {
        // A dataset has no checklist: it needs neither its dependencies
        // nor the workflows.
        const depsRead: Promise<DependencyWire[]> =
          subject.kind === "map"
            ? readJson<{ datasets: DependencyWire[] }>(
                `/api/maps/${subject.id}/dependencies`,
                "list the map's datasets",
              ).then((b) => b.datasets)
            : subject.kind === "workflow"
              ? readJson<{ datasets: DependencyWire[] }>(
                  `/api/recipes/${subject.id}/dependencies`,
                  "list the workflow's datasets",
                ).then((b) => b.datasets)
              : Promise.resolve([]);
        const [deps, listed, workflows] = await Promise.all([
          depsRead,
          readJson<ProjectRowWire[]>("/api/projects", "load the projects"),
          subject.kind === "dataset" ? Promise.resolve([]) : readRecipes("workflow"),
        ]);
        if (cancelled) return;
        setAnswered({
          attempt: mine,
          reads: {
            status: "ready",
            deps,
            projects: listed.filter(mayFile),
            reached: new Map(listed.map((p) => [p.id, p])),
            workflowProjects: new Map(workflows.map((w) => [w.id, w.projectId])),
          },
        });
        // One's own datasets start selected, and for a map the workflows of
        // one's own that make them.
        setChecked(initialSelection(subject, deps));
      } catch (e) {
        if (!cancelled)
          setAnswered({
            attempt: mine,
            reads: {
              status: "failed",
              error:
                e instanceof Error
                  ? e.message
                  : serverUnreachable("open the dialog"),
            },
          });
      }
    })();
    return () => {
      cancelled = true;
    };
    // The subject's identity and kind decide the reads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subject.id, subject.kind, attempt]);

  const copy = subjectCopy(subject.kind);
  const title = dialogTitleParts(subject);
  // The project a moving subject is in — unavailable as a destination;
  // for a dataset, every project it is already in.
  const currentIds = useMemo(
    () =>
      new Set(
        subject.kind === "dataset"
          ? subject.projectIds
          : subject.projectId
            ? [subject.projectId]
            : [],
      ),
    [subject],
  );

  const ready = reads.status === "ready" ? reads : null;
  const producers = useMemo(
    () => (ready ? producersOf(subject, ready.deps) : []),
    [ready, subject],
  );
  const selectable = useCallback(
    (id: string) => !currentIds.has(id) && !ready?.reached.get(id)?.ownerDeactivated,
    [currentIds, ready],
  );
  // Who is in one's own projects, and in no one else's: those say their
  // owner, and nothing is asked about them.
  const people = useProjectPeopleNow(
    useMemo(() => [...(ready?.reached.values() ?? [])].filter(isOwn).map((p) => p.id), [ready]),
  );
  // Two of one name are told apart wherever this window names one of them.
  const apart = useMemo(() => toldApart([...(ready?.reached.values() ?? [])], people), [ready, people]);
  const names = useMemo(
    () => new Map([...(ready?.reached.values() ?? [])].map((p) => [p.id, nameWithMark(p.name, apart.get(p.id))])),
    [ready, apart],
  );
  const placeOf = useCallback(
    (id: string): Place => {
      const project = ready?.reached.get(id);
      return project ? reachedPlace({ ...project, name: names.get(id) ?? project.name }, people.get(id)) : { kind: "not-in", id };
    },
    [ready, people, names],
  );
  const { shown, hits } = searchRows(
    ready?.projects ?? [],
    query,
    destination?.kind === "existing" ? destination.id : null,
  );
  const foot = footer(
    ready?.deps ?? [],
    checked,
    destination,
    (id) => names.get(id) ?? null,
    subject.kind,
    movesOnFiling(subject),
  );
  const long = destination?.kind === "new" ? tooLong(newName, NAME_LIMIT) : null;
  const canConfirm = ready !== null && foot.enabled && !submitting && !long;
  const picked: { id: string | null; place: Place } | null =
    destination?.kind === "existing"
      ? { id: destination.id, place: placeOf(destination.id) }
      : destination?.kind === "new"
        ? { id: null, place: { kind: "new" } }
        : null;
  /** The project a workflow that may go along is in. */
  const workflowPlace = (id: string) => {
    const projectId = ready?.workflowProjects.get(id) ?? null;
    return projectId === null ? null : { id: projectId, place: placeOf(projectId) };
  };
  const seen = accessLine({
    noun: subject.kind,
    from: [...currentIds].map(placeOf),
    to: picked?.place ?? null,
    data: (ready?.deps ?? [])
      .filter((d) => addable(d) && checked.datasets.has(d.id))
      .map((d) => d.projectIds.map(placeOf)),
    workflows: producers
      .filter((p) => p.owned && checked.workflows.has(p.id))
      .map((p) => [workflowPlace(p.id)?.place].filter((place) => place !== undefined)),
  });
  // Filed where the reader is not: the directory does not list it.
  const unreached = useMemo(
    () => (ready ? [...currentIds].filter((id) => !ready.reached.has(id)) : []),
    [ready, currentIds],
  );

  const notIn = notInNote(subject.kind, unreached.length);
  const places = ready ? takeOutPlaces({ projectIds: [...currentIds] }, null, [...ready.reached.values()]) : [];
  const [named, unnamed] = [places.filter((place) => place.name !== null), places.filter((place) => place.name === null)];

  const confirm = useCallback(async () => {
    if (!ready || !destination || inFlight.current) return;
    inFlight.current = true;
    setSubmitting(true);
    setRefusal(null);
    const intent = filingIntent(subject, ready.deps, checked);
    const members = membershipBody(intent);
    const datasetIds = members.addTables ?? [];
    const workflowIds =
      subject.kind === "map" ? (members.addRecipes ?? []) : [];
    try {
      let projectId: string;
      let projectName: string;
      if (destination.kind === "existing") {
        const response = await fetch(
          `/api/projects/${destination.id}/members`,
          {
            method: "PATCH",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(members),
          },
        );
        if (!response.ok) {
          const { message, gone } = await refusedFiling(response, destination.id);
          // The list is read again without it, for another one to be picked.
          if (gone === "project") { setDestination(null); setAttempt((a) => a + 1); }
          throw new Error(gone === "project" ? `${message} Choose another one.` : message);
        }
        projectId = destination.id;
        projectName = names.get(destination.id) ?? "";
      } else {
        const response = await fetch("/api/projects", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ name: destination.name.trim(), distinctName: true, members }),
        });
        if (!response.ok) throw new Error(await readApiError(response));
        const created = (await response.json()) as {
          id: string;
          name: string;
        };
        projectId = created.id;
        projectName = created.name;
        // The shell's name directory must know the new destination
        // before the next object path renders it.
        invalidateProjects();
      }
      onDone({ projectId, projectName, datasetIds, workflowIds });
    } catch (e) {
      // A refusal keeps the dialog and every selection; the substrate's
      // contract means nothing changed.
      setRefusal(
        e instanceof Error ? e.message : "The change couldn't be applied.",
      );
      inFlight.current = false;
      setSubmitting(false);
    }
  }, [ready, destination, checked, subject, names, onDone]);

  const pickNew = (proposed: string, overwrite = false) => {
    // The no-match Enter path carries ITS query even over an older
    // draft; a plain radio pick keeps what was typed before.
    const name = overwrite && proposed ? proposed : newName || proposed;
    setDestination({ kind: "new", name });
    if (name !== newName) setNewName(name);
  };

  return (
    <Dialog
      label={dialogTitle(subject)}
      onClose={() => {
        if (!submitting) onClose();
      }}
      className={styles.dialog}
    >
      <div className={styles.head}>
        <span className={styles.title}>
          {title.before}
          <strong>{title.name}</strong>
          {title.after}
        </span>
        {copy.subtitle !== null && <small>{copy.subtitle}</small>}
      </div>

      {reads.status === "pending" && (
        <div className={styles.stateBlock}>
          <Spinner />
          <span>{copy.reading}</span>
        </div>
      )}
      {reads.status === "failed" && (
        <div className={styles.stateBlock}>
          <ErrorNote
            message={reads.error}
            onRetry={() => setAttempt((a) => a + 1)}
          />
        </div>
      )}

      {ready && (
        <div className={styles.body}>
          {unreached.length > 0 && (
            <div className={styles.unreached} data-unreached-project>
              <span>
                <b>{notIn.where}</b> {notIn.rest}
              </span>
              <Button variant="quiet" onClick={() => onTakeOut(unnamed)} disabled={submitting}>
                Take it out
              </Button>
            </div>
          )}
          {named.length > 0 && (
            <div className={styles.unreached} data-in-project>
              <span>In <b>{listNames(named.map((place) => names.get(place.id)!))}</b>.</span>
              <Button variant="quiet" onClick={() => onTakeOut(named)} disabled={submitting}>
                Take it out
              </Button>
            </div>
          )}
          <div className={styles.selHead}>Project</div>
          <TextInput
            tier="place"
            className={styles.findInput}
            placeholder="Find a project…"
            aria-label="Find a project"
            autoFocus
            value={query}
            accepted=""
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter") return;
              e.preventDefault();
              const resolved = resolveEnter(hits, query, selectable);
              if (!resolved) return;
              if (resolved.kind === "pick")
                setDestination({ kind: "existing", id: resolved.id });
              else pickNew(resolved.name, true);
            }}
          />
          <div className={styles.pickList}>
            <div className={styles.pickRows}>
              {shown.map((p) => {
                const on =
                  destination?.kind === "existing" && destination.id === p.id;
                const who = currentIds.has(p.id)
                  ? CURRENT_WORD
                  : p.ownerDeactivated
                    ? READ_ONLY_WORD
                    : placeWords(placeOf(p.id));
                return (
                  <label
                    key={p.id}
                    className={styles.pRow}
                    data-on={on || undefined}
                    data-off={!selectable(p.id) || undefined}
                  >
                    <input
                      type="radio"
                      name="add-destination"
                      checked={on}
                      disabled={!selectable(p.id)}
                      onChange={() =>
                        setDestination({ kind: "existing", id: p.id })
                      }
                    />
                    <span className={styles.pName} title={names.get(p.id)}>
                      {apart.get(p.id) === who ? p.name : names.get(p.id)}
                    </span>
                    <span className={styles.pMeta} title={who || undefined} data-project-people>
                      {who}
                    </span>
                  </label>
                );
              })}
              {hits.length === 0 && (
                <div className={styles.pickEmpty}>
                  {query.trim() ? <>No project named <b>{query.trim()}</b>.</> : "You have no project to add to yet."}
                </div>
              )}
            </div>
            <div className={styles.pickFoot}>
              <div className={styles.rule} />
              <label
                className={styles.pRow}
                data-on={destination?.kind === "new" || undefined}
              >
                <input
                  type="radio"
                  name="add-destination"
                  checked={destination?.kind === "new"}
                  onChange={() => pickNew(query.trim())}
                />
                {destination?.kind === "new" ? (
                  <TextInput
                    tier="place"
                    className={styles.newNameInput}
                    placeholder="Name the project"
                    aria-label="New project name"
                    autoFocus
                    {...fieldError(long, longId)}
                    value={newName}
                    onChange={(e) => {
                      setNewName(e.target.value);
                      setDestination({ kind: "new", name: e.target.value });
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && canConfirm) {
                        e.preventDefault();
                        void confirm();
                      }
                    }}
                  />
                ) : (
                  <span className={styles.pNameMuted}>New project</span>
                )}
                <span className={styles.pMeta} data-project-people>
                  {placeWords({ kind: "new" })}
                </span>
              </label>
              <FieldMessage id={longId} polite className={styles.newNameLong}>{long}</FieldMessage>
            </div>
          </div>
          <AccessNote phrases={seen} className={styles.access} />

          {copy.checklist !== null && (
            <div className={styles.selHead}>
              {copy.checklist} <small>{ready.deps.length}</small>
              <span className={styles.selAll}>
                <button
                  type="button"
                  onClick={() =>
                    setChecked({
                      ...checked,
                      datasets: new Set(ready.deps.filter(addable).map((d) => d.id)),
                    })
                  }
                >
                  All
                </button>
                <i>·</i>
                <button type="button" onClick={() => setChecked({ ...checked, datasets: new Set() })}>
                  None
                </button>
              </span>
            </div>
          )}
          {copy.checklist !== null && (
            <div className={styles.checkRows}>
              {ready.deps.map((d) => {
                const others = d.projectIds
                  .filter((id) => !currentIds.has(id) && ready.projects.some((p) => p.id === id))
                  .map((id) => names.get(id)!)
                  .sort((a, b) => a.localeCompare(b));
                const mine = addable(d);
                const missing =
                  subject.kind === "map"
                    ? missingLayerLine(picked?.place ?? null, {
                        goesAlong: mine && checked.datasets.has(d.id),
                        isThere: picked?.id != null && d.projectIds.includes(picked.id),
                      })
                    : null;
                return (
                  <label
                    key={d.id}
                    className={styles.checkRow}
                    data-not-addable={mine ? undefined : ""}
                  >
                    <input
                      type="checkbox"
                      checked={mine && checked.datasets.has(d.id)}
                      disabled={!mine}
                      onChange={(e) => {
                        const next = new Set(checked.datasets);
                        if (e.target.checked) next.add(d.id);
                        else next.delete(d.id);
                        setChecked({ ...checked, datasets: next });
                      }}
                    />
                    <span
                      className={styles.typeTile}
                      data-kind={geometryKind(d.geometryType, d.geometryColumn)}
                    >
                      <GeometryIcon
                        kind={geometryKind(d.geometryType, d.geometryColumn)}
                      />
                    </span>
                    {/* The plain name; someone else's names its owner on
                        the line under it. */}
                    <span className={styles.dsName} title={d.name}>{d.name}</span>
                    <span className={styles.dsMeta}>
                      {TABLE_SOURCES[d.source].word} ·{" "}
                      {d.rowCount.toLocaleString("en-US")} row
                      {d.rowCount === 1 ? "" : "s"}
                    </span>
                    {!mine && <NotYoursLine owner={d.owner} />}
                    {d.producer && (
                      <span className={styles.dsSub}>
                        {d.producer.id === subject.id ? (
                          <>its own result</>
                        ) : (
                          <>
                            made by <b>{d.producer.name}</b>
                          </>
                        )}
                      </span>
                    )}
                    {mine && others.length > 0 && (
                      <span className={styles.dsSub}>
                        also in <b>{others.join(", ")}</b>, stays shared
                      </span>
                    )}
                    {missing && (
                      <span className={`${styles.dsSub} ${styles.missing}`} data-missing-layer>
                        <WarnIcon />
                        <span>{missing}</span>
                      </span>
                    )}
                  </label>
                );
              })}
              {ready.deps.length === 0 && (
                <div className={styles.pickEmpty}>{copy.empty}</div>
              )}
            </div>
          )}
          {/* The workflows that make those datasets, each a box of its own:
              a dataset can be filed without the workflow that makes it, and
              the workflow without its dataset. */}
          {copy.checklist !== null && producers.length > 0 && (
            <>
              <div className={styles.selHead}>
                Workflows that make them <small>{producers.length}</small>
              </div>
              <div className={styles.checkRows} data-producers>
                {producers.map((p) => {
                  const ticked = p.owned && checked.workflows.has(p.id);
                  const leaves = ticked ? movesOutLine(workflowPlace(p.id), picked) : null;
                  return (
                    <label
                      key={p.id}
                      className={styles.checkRow}
                      data-not-addable={p.owned ? undefined : ""}
                    >
                      <input
                        type="checkbox"
                        checked={ticked}
                        disabled={!p.owned}
                        onChange={(e) => {
                          const next = new Set(checked.workflows);
                          if (e.target.checked) next.add(p.id);
                          else next.delete(p.id);
                          setChecked({ ...checked, workflows: next });
                        }}
                      />
                      <span className={styles.typeTile} data-kind="workflow">
                        <KindIcon kind="workflow" />
                      </span>
                      <span className={styles.dsName} data-producer-name>
                        {p.name}
                      </span>
                      <span className={styles.dsMeta}>Workflow</span>
                      {!p.owned && <NotYoursLine owner={p.owner} />}
                      {leaves && <span className={styles.dsSub} data-moves-out>{leaves}</span>}
                    </label>
                  );
                })}
              </div>
            </>
          )}
        </div>
      )}

      {refusal && (
        <div className={styles.refusal}>
          <ErrorNote message={refusal} onDismiss={() => setRefusal(null)} />
        </div>
      )}

      <div className={styles.foot}>
        <span className={styles.status}>{ready ? foot.status : ""}</span>
        <Button variant="quiet" onClick={onClose} disabled={submitting}>
          Cancel
        </Button>
        <Button
          variant="primary"
          className={styles.go}
          onClick={() => void confirm()}
          disabled={!canConfirm}
          busy={submitting}
        >
          <span className={styles.goLabel} title={foot.label}>
            {foot.label}
          </span>
        </Button>
      </div>
    </Dialog>
  );
}

/** Whose a dataset or a workflow is that cannot come along, and who can add it. */
function NotYoursLine({ owner }: { owner?: PersonLabel }) {
  const { whose, rest } = onlyTheyAdd(owner);
  return <span className={styles.dsSub}>{whose && <b>{whose}</b>}{rest}</span>;
}
