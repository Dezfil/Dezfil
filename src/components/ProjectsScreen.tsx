"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { readApiError } from "./api";
import {
  IconDownload,
  IconFolder,
  IconGrid,
  IconList,
  IconPeople,
  IconRename,
  IconSearch,
} from "./gallery-icons";
import { CardDelete } from "./CardDelete";
import { invalidateProjects } from "./shell/use-project-name";
import {
  ProjectCard,
  ProjectRow,
  ProjectsListHead,
} from "./projects/ProjectCollection";
import { useOperations } from "./builder/drawer/use-operations";
import { ExportProjectDialog } from "./projects/ExportProjectDialog";
import { badName, NameField, namingRefusal, type NamingProblem } from "./NameField";
import { ListArea } from "./ui/ListArea";
import { listShown } from "./list-states";
import { Button } from "./ui/Button";
import { Dialog } from "./ui/Dialog";
import { ErrorNote } from "./ui/ErrorNote";
import { BoxInput, FieldBox, Select, TextInput } from "./ui/Field";
import { ListCount, ListHeading } from "./ListHeading";
import { PictureRendererNotice } from "./PictureRendererNotice";
import { readPictureListing } from "./picture-poll";
import { useLimitMark } from "./use-instance-rules";
import { PicturePoll } from "./PicturePoll";
import { PlusIcon, SignOutIcon } from "./ui/icons";
import { LeaveProjectDialog } from "./projects/LeaveProjectDialog";
import { ownPages, type ProjectNote } from "./projects/leaving";
import { ProjectNotice } from "./projects/ProjectNotice";
import { useDepartureNotice } from "./projects/departure-notice";
import { deleteQuestion } from "./projects/project-words";
import { useSignedInSqlName } from "./sharing/signed-in";
import {
  filterProjects,
  PROJECT_SORTS,
  projectPictures,
  sortProjects,
  unfiledCounts,
  unfiledDatasetCount,
  workflowCounts,
  type PictureItem,
  type ProjectOverview,
  type ProjectsSort,
} from "./projects/model";
import { useProjectsWorld, type ProjectsWorld } from "./projects/read";
import { PeopleChip } from "./sharing/PeopleMarks";
import { peopleMark } from "./sharing/people";
import { ShareDialog } from "./sharing/ShareDialog";
import { peopleRead, useProjectPeople, useProjectPeopleNow } from "./sharing/use-project-people";
import { usePlaceEdit } from "./use-place-edit";
import { untilViewSettled, useViewPrefs } from "./use-view-prefs";
import gallery from "./gallery.module.css";
import styles from "./ProjectsScreen.module.css";

/* The Projects list: cards or rows over the composed reads, the picture
   by count, the counts that drop zeros, name-only creation, in-place
   rename, deletion with its consequence stated, and the line on what is
   in no project. View and sort persist through the workspace settings like
   the sibling lists. */

const NAME_MAX = 120;

const count = (n: number, word: string) =>
  `${n} ${word}${n === 1 ? "" : "s"}`;

export function ProjectsScreen({
  rendererNotice,
}: {
  /** Whether the reader is an administrator told the pictures have no
   * renderer, as the page was served. */
  rendererNotice?: boolean;
} = {}) {
  const router = useRouter();
  const me = useSignedInSqlName();
  const { notice: departureNotice, clear: clearDeparture } = useDepartureNotice();
  const { state, retry, mutate, refresh } = useProjectsWorld();
  const world = state.status === "ready" ? state.value : null;
  // The workflow miniature's group hues (the same read the home makes).
  const { operations } = useOperations();
  const groupOf = useCallback(
    (operation: string) =>
      operations?.find((o) => o.id === operation)?.group ?? null,
    [operations],
  );

  const [actionError, setActionError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  // Remembered through the workspace settings like the sibling lists:
  // read once on load, written on change.
  const { view, sort, settled, setView, setSort } = useViewPrefs<ProjectsSort>(
    "projects",
    "updated",
    PROJECT_SORTS,
  );
  const [draftName, setDraftName] = useState<string | null>(null);
  const [nameProblem, setNameProblem] = useState<NamingProblem | null>(null);
  const limit = useLimitMark("projects", world ? `${world.projects.length} ${nameProblem?.words}` : null);
  const [creating, setCreating] = useState(false);
  const [exporting, setExporting] = useState<{ id: string; name: string } | null>(null);
  // How the last act on a project went: left, exported or handed over.
  const [note, setNote] = useState<ProjectNote | null>(departureNotice);
  useEffect(() => clearDeparture(), [clearDeparture]);
  const [leaving, setLeaving] = useState<ProjectOverview | null>(null);
  // The share dialog, the owner's, opened from a card's Share action.
  const [sharing, setSharing] = useState<ProjectOverview | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  // A departure removes the card whose action opened the confirmation, so
  // focus goes to search instead. It moves in an effect of the render that
  // closes the dialog: by then the dialog's own cleanup has released the
  // page behind it and tried its opener. Asked any earlier, the search box
  // is still inert and a browser ignores the call.
  const [departures, setDepartures] = useState(0);
  useEffect(() => {
    if (departures > 0) searchRef.current?.focus();
  }, [departures]);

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

  const shown = useMemo(
    () =>
      world ? sortProjects(filterProjects(world.projects, query), sort) : null,
    [world, query, sort],
  );
  const pictures = useMemo(
    () =>
      world
        ? projectPictures({
            maps: world.maps,
            workflows: world.workflows,
          })
        : new Map<string, PictureItem[]>(),
    [world],
  );
  // The maps drawn in the shown projects' pictures, at most four a project.
  const pictured = useMemo(
    () =>
      shown?.flatMap((p) =>
        (pictures.get(p.id) ?? []).flatMap((item) => (item.kind === "map" ? [item.map] : [])),
      ) ?? null,
    [shown, pictures],
  );
  // A project's people are its owner's to see counted: the projects one
  // owns are asked; one shared with one already says whose it is.
  const ownedIds = useMemo(
    () =>
      (world?.projects ?? [])
        .filter((p) => !p.role || p.role === "owner")
        .map((p) => p.id),
    [world],
  );
  const people = useProjectPeople(ownedIds);
  // Who loses access is asked when the question of a deletion opens.
  const [asking, setAsking] = useState<string | null>(null);
  const losing = useProjectPeopleNow(useMemo(() => (asking ? [asking] : []), [asking]));
  const markOf = (p: ProjectOverview) => (
    <PeopleChip mark={peopleMark(p, people.get(p.id))} />
  );
  const wfCounts = useMemo(
    () => (world ? workflowCounts(world.workflows) : new Map<string, number>()),
    [world],
  );
  const unfiled = useMemo(
    () =>
      world
        ? unfiledCounts({
            maps: world.maps,
            workflows: world.workflows,
            unfiledDatasets: unfiledDatasetCount(world.tables),
          })
        : null,
    [world],
  );

  const createProject = useCallback(async () => {
    const name = (draftName ?? "").trim();
    if (!name) {
      setNameProblem(badName("Give it a name."));
      return;
    }
    if (name.length > NAME_MAX) {
      setNameProblem(badName(`At most ${NAME_MAX} characters.`));
      return;
    }
    setCreating(true);
    try {
      const response = await fetch("/api/projects", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name }),
      });
      if (!response.ok) {
        setNameProblem(await namingRefusal(response));
        return;
      }
      const record = (await response.json()) as {
        id: string;
        name: string;
        note: string | null;
        createdAt: string;
        updatedAt: string;
      };
      const fresh: ProjectOverview = {
        ...record,
        mapCount: 0,
        publishedMapCount: 0,
        recipeCount: 0,
        tableCount: 0,
        sizeBytes: 0,
        sizeComplete: true,
      };
      mutate((w) => ({ ...w, projects: [fresh, ...w.projects.filter(project => project.id !== fresh.id)] }));
      invalidateProjects();
      setDraftName(null);
      setActionError(null);
    } catch (e) {
      setNameProblem({
        words: e instanceof Error ? e.message : "The project couldn't be created.",
        name: false,
      });
    } finally {
      setCreating(false);
    }
  }, [draftName, mutate]);

  const renameProject = useCallback(
    async (name: string, id: string): Promise<string | null> => {
      const trimmed = name.trim();
      const current = world?.projects.find((p) => p.id === id);
      if (!current || !trimmed || trimmed === current.name) return null;
      try {
        const response = await fetch(`/api/projects/${id}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ name: trimmed }),
        });
        if (!response.ok) throw new Error(await readApiError(response));
        // The answer carries the advanced updated time: applying it
        // keeps the Recently-updated sort truthful without a reload.
        const record = (await response.json()) as {
          name: string;
          note: string | null;
          updatedAt: string;
        };
        mutate((w) => ({
          ...w,
          projects: w.projects.map((p) =>
            p.id === id ? { ...p, ...record } : p,
          ),
        }));
        invalidateProjects();
        setActionError(null);
        return null;
      } catch (e) {
        const why = e instanceof Error ? e.message : "The project couldn't be renamed.";
        setActionError(why);
        return why;
      }
    },
    [world, mutate],
  );
  const renaming = usePlaceEdit(renameProject);

  const deleteProject = useCallback(
    async (id: string) => {
      setDeletingId(id);
      try {
        const response = await fetch(`/api/projects/${id}`, {
          method: "DELETE",
        });
        if (!response.ok) throw new Error(await readApiError(response));
        // The project goes; its maps and workflows are in none; a dataset
        // stays in its other projects. The quiet refresh
        // below reads the server truth the client cannot derive.
        mutate((w: ProjectsWorld) => ({
          ...w,
          projects: w.projects.filter((p) => p.id !== id),
          maps: w.maps.map((m) =>
            m.projectId === id ? { ...m, projectId: null } : m,
          ),
          workflows: w.workflows.map((wf) =>
            wf.projectId === id ? { ...wf, projectId: null } : wf,
          ),
        }));
        invalidateProjects();
        setActionError(null);
        refresh().catch(() => {
          /* What is shown is already correct except dataset counts;
             the next load reads the truth */
        });
      } catch (e) {
        setActionError(
          e instanceof Error ? e.message : "The project couldn't be deleted.",
        );
      } finally {
        setDeletingId(null);
      }
    },
    [mutate, refresh],
  );

  const open = useCallback(
    (id: string) => router.push(`/projects/${id}`),
    [router],
  );

  const nameCell = (p: ProjectOverview) =>
    renaming.edit?.of === p.id ? (
      <TextInput
        tier="place"
        className={styles.renameInput}
        value={renaming.edit.text}
        autoFocus={renaming.edit.problem === null}
        aria-invalid={renaming.edit.problem !== null || undefined}
        maxLength={NAME_MAX + 1}
        aria-label="Project name"
        onClick={(e) => e.stopPropagation()}
        onChange={(e) => renaming.type(e.target.value)}
        onBlur={renaming.leave}
        onKeyDown={(e) => {
          // The card is a link with its own Enter: the edit's keys are
          // the edit's alone (the journey caught the bubble opening the
          // project mid-rename).
          e.stopPropagation();
          if (e.key === "Enter") e.currentTarget.blur();
        }}
        onCancel={renaming.close}
      />
    ) : (
      <span className={gallery.cardName}>{p.name}</span>
    );

  const acts = (p: ProjectOverview, rowStyle: string) => {
    // Members export what they can read or end their own grant.
    const owned = !p.role || p.role === "owner";
    const asks = deleteQuestion(p.name, peopleRead(losing.get(p.id)));
    return (
      <span className={rowStyle}>
        {owned && (
          <button
            data-hint="Rename project"
            aria-label={`Rename ${p.name}`}
            onClick={(e) => {
              e.stopPropagation();
              renaming.open(p.name, p.id);
            }}
          >
            <IconRename />
          </button>
        )}
        <button
          data-hint="Export bundle"
          aria-label={`Export ${p.name}`}
          onClick={(e) => {
            e.stopPropagation();
            setExporting({ id: p.id, name: p.name });
          }}
        >
          <IconDownload />
        </button>
        {!owned && (
          <button
            className={gallery.deleteAct}
            data-hint="Leave project"
            aria-label={`Leave ${p.name}`}
            onClick={(e) => {
              e.stopPropagation();
              e.currentTarget.focus();
              setLeaving(p);
            }}
          >
            <SignOutIcon />
          </button>
        )}
        {owned && (
          <button
            data-hint="Share project"
            aria-label={`Share ${p.name}`}
            data-share-action
            onClick={(e) => {
              e.stopPropagation();
              setSharing(p);
            }}
          >
            <IconPeople />
          </button>
        )}
        {owned && (
          <CardDelete
            label={`Delete ${p.name}`}
            armedLabel={asks.label}
            hint="Delete project"
            question={asks.question}
            disabled={deletingId === p.id}
            onArmed={(armed) => setAsking((now) => (armed ? p.id : now === p.id ? null : now))}
            onConfirm={() => deleteProject(p.id)}
          />
        )}
      </span>
    );
  };

  const startProject = () => {
    setNameProblem(null);
    setDraftName("");
  };

  const newTile = (
    <button
      className={gallery.ghost}
      onClick={startProject}
    >
      <span className={gallery.plus}>
        <PlusIcon />
      </span>
      <b>New project</b>
      <small className={styles.tileLine}>Keep maps and data together, and share them</small>
    </button>
  );

  const place = listShown("projects", {
    read: untilViewSettled(state, settled),
    held: world?.projects.length ?? 0,
    left: shown?.length ?? 0,
    query,
  });

  return (
    <PicturePoll cards={pictured} read={readProjectMaps}>
    <div className={styles.screen}>
      {/* The one heading. */}
      <ListHeading
        title="Projects"
        titleRef={titleRef}
        mark={limit}
        line={null}
        action={{
          label: "New project",
          onClick: startProject,
          away: place.is === "empty",
        }}
      />

      {actionError && (
        <ErrorNote
          message={actionError}
          onDismiss={() => setActionError(null)}
        />
      )}

      {/* The toolbar from zero (the pick of the full row from the
          start): the row no longer waits for the first project, so the
          page never changes shape when one lands. */}
      <div className={gallery.toolbar}>
        <FieldBox as="label" className={gallery.search}>
          <IconSearch />
          <BoxInput
            ref={searchRef}
            accepted=""
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search projects…"
            aria-label="Search projects"
          />
          <kbd>/</kbd>
        </FieldBox>
        <div className={gallery.tail}>
          <ListCount left={shown?.length ?? 0} held={world?.projects.length ?? 0} />
          <label className={gallery.sort}>
            Sort
            <Select
              tier="place"
              className={gallery.sortPick}
              value={sort}
              onChange={(e) => setSort(e.target.value as ProjectsSort)}
              aria-label="Sort projects"
            >
              <option value="updated">Recently changed</option>
              <option value="name">Name A–Z</option>
              <option value="largest">Largest</option>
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

      {note && <ProjectNotice note={note} landing={titleRef} onDismiss={() => setNote(null)} />}

      <div className={gallery.scroller}>
        <ListArea
          shown={place}
          icon={<IconFolder />}
          title={titleRef}
          search={searchRef}
          onAdd={startProject}
          onAgain={retry}
          onClear={() => setQuery("")}
        >
          {() => (
            <>
              {/* The new-item card is the grid's first cell, as on the
                  sibling lists. */}
              {shown && view === "grid" && (
                <div className={gallery.grid}>
                  {newTile}
                  {shown.map((p, i) => (
                    <ProjectCard
                      key={p.id}
                      project={p}
                      mark={markOf(p)}
                      picture={pictures.get(p.id) ?? []}
                      workflowCount={wfCounts.get(p.id) ?? 0}
                      groupOf={groupOf}
                      nameCell={nameCell(p)}
                      acts={acts(p, styles.actsRow)}
                      onOpen={() => open(p.id)}
                      delay={Math.min(45 + i * 45, 380)}
                    />
                  ))}
                </div>
              )}

              {shown && view === "list" && (
                <div className={gallery.listCard}>
                  <ProjectsListHead />
                  {shown.map((p) => (
                    <ProjectRow
                      key={p.id}
                      project={p}
                      mark={markOf(p)}
                      picture={pictures.get(p.id) ?? []}
                      workflowCount={wfCounts.get(p.id) ?? 0}
                      groupOf={groupOf}
                      nameCell={nameCell(p)}
                      acts={acts(p, gallery.rowActs)}
                      onOpen={() => open(p.id)}
                    />
                  ))}
                </div>
              )}

              {unfiled?.any && (
                <div className={styles.unfiled}>
                  <span>
                    <b>Not in a project:</b> {count(unfiled.maps, "map")} ·{" "}
                    {count(unfiled.workflows, "workflow")} ·{" "}
                    {count(unfiled.datasets, "dataset")}
                  </span>
                </div>
              )}
            </>
          )}
        </ListArea>
      </div>
      {world && settled && <PictureRendererNotice shown={rendererNotice} />}

      {exporting && (
        <ExportProjectDialog
          projectId={exporting.id}
          projectName={exporting.name}
          onClose={() => setExporting(null)}
          onDone={(message) => {
            setExporting(null);
            setNote({ text: message });
          }}
        />
      )}
      {leaving && world && (
        <LeaveProjectDialog
          projectId={leaving.id}
          projectName={leaving.name}
          own={ownPages(world, leaving.id, me)}
          tables={world.tables}
          onClose={() => setLeaving(null)}
          onDone={(left) => {
            mutate((current) => ({ ...current, projects: current.projects.filter(p => p.id !== leaving.id) }));
            setLeaving(null);
            setNote(left);
            setDepartures((n) => n + 1);
            refresh().catch(() => retry());
          }}
        />
      )}
      {sharing && world && (
        <ShareDialog
          projectId={sharing.id}
          projectName={sharing.name}
          // What the card says it holds: the workflows by the listing,
          // as the card counts them.
          counts={{
            maps: sharing.mapCount,
            workflows: wfCounts.get(sharing.id) ?? 0,
            datasets: sharing.tableCount,
          }}
          tables={world.tables.filter((t) => t.projectIds.includes(sharing.id))}
          onClose={() => setSharing(null)}
          onTransferred={(sentence) => {
            // Handed over: the card re-reads as its new Editor's.
            setSharing(null);
            invalidateProjects();
            setNote({ text: sentence });
            refresh().catch(() => {
              /* A failed re-read keeps what is shown; the next load
                 reads the truth */
            });
          }}
        />
      )}

      {draftName !== null && (
        <Dialog
          label="New project"
          onClose={() => {
            if (!creating) setDraftName(null);
          }}
          className={styles.dialog}
        >
          <div className={styles.dialogHead}>
            <strong>New project</strong>
            <small>A project keeps maps, workflows and data together. It is also what you share with people.</small>
          </div>
          <NameField
            label="Name"
            autoFocus
            value={draftName}
            problem={nameProblem}
            maxLength={NAME_MAX + 1}
            disabled={creating}
            onChange={(name) => {
              setDraftName(name);
              setNameProblem(null);
            }}
            onEnter={() => void createProject()}
          />
          <div className={styles.foot}>
            <Button
              variant="quiet"
              onClick={() => setDraftName(null)}
              disabled={creating}
            >
              Cancel
            </Button>
            <Button
              variant="primary"
              onClick={() => void createProject()}
              busy={creating}
            >
              Create
            </Button>
          </div>
        </Dialog>
      )}
    </div>
    </PicturePoll>
  );
}

/** The maps listing the projects' pictures come from, asked again for the
 * pictures alone while a map in a shown picture waits for one. */
function readProjectMaps() {
  return readPictureListing("/api/maps");
}
