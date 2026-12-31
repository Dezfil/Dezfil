"use client";

import { membershipBody, type FilingBases } from "./filing-intent";
import { useCallback, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { inOneBreath } from "../document-states/named";
import { WAYS_BACK } from "../document-states/no-longer-available";
import { GeometryIcon, geometryKind } from "../gallery-icons";
import { TextInput } from "../ui/Field";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { ErrorNote } from "../ui/ErrorNote";
import { Spinner } from "../Spinner";
import { Tabs, type TabSpec } from "../ui/Tabs";
import { useProjectPeopleNow } from "../sharing/use-project-people";
import { useProjectFacts, type ProjectFact } from "../shell/use-project-name";
import { leavingLine, othersMayBeIn, type Place } from "./access-model";
import { AccessNote } from "./AccessNote";
import { KindIcon } from "./ProjectPicture";
import type { DependencyWire } from "./add-model";
import { readJson, type CatalogueState } from "./home-read";
import { staysOutLine } from "./not-yours";
import {
  PICKER_LINE,
  bringAlong,
  broughtLine,
  comesWith,
  composeChange,
  emptySelection,
  pickerEmptyLine,
  pickerItems,
  pickerLabel,
  pickerStatus,
  pickerTitle,
  searchItems,
  type DepsRead,
  type Members,
  type PickItem,
  type PickKind,
  type Selection,
} from "./picker-model";
import { whereLine, whereNames } from "./recent-model";
import { useSignedInSqlName } from "../sharing/signed-in";
import { refusedFiling, type RefusedFiling } from "./refused-filing";
import { nameWithMark, useToldApart } from "./told-apart";
import styles from "./AddItemsDialog.module.css";

/**
 * The project-first picker (the ruled window at one size): three tabs
 * over what is not yet in this project, a search per tab, selections
 * kept across tabs, the footer counting what will join — the picked
 * objects and what they bring, each once — and one atomic membership
 * change. A picked map's or workflow's bring-along set is read when it
 * is picked and cached; while any read is pending or failed,
 * confirmation waits, never files with an empty set. Only one's own work
 * is listed, and the window says so.
 */

type Tab = "maps" | "workflows" | "datasets";
const TABS: readonly TabSpec<Tab>[] = [
  { value: "maps", label: "Maps" },
  { value: "workflows", label: "Workflows" },
  { value: "datasets", label: "Data" },
];
function readKey(kind: PickKind, id: string) {
  return `${kind}:${id}`;
}

/** The projects named, as far as the reader may know who is in each. Known
 * of one's own alone: the people of anyone else's are not asked for. While it
 * is being read whose a project is, one the page has a name for is one the
 * reader is in, with people that are not known yet. */
function usePlaces(projectId: string, facts: ReadonlyMap<string, ProjectFact> | null, others: readonly string[], nameOf: (id: string) => string | undefined): (id: string) => Place {
  const isOwn = (fact: { role?: string } | undefined) => fact !== undefined && (!fact.role || fact.role === "owner");
  const own = [projectId, ...others].filter((id) => isOwn(facts?.get(id))).sort().join("\n");
  const people = useProjectPeopleNow(useMemo(() => (own ? own.split("\n") : []), [own]));
  return (id) => {
    const fact = facts?.get(id), name = nameOf(id) ?? fact?.name;
    if (name === undefined) return { kind: "not-in", id };
    return !fact || isOwn(fact)
      ? { kind: "own", id, name, people: people.get(id) ?? { status: "loading" } }
      : { kind: "theirs", id, name, owner: fact.owner ?? null };
  };
}

export function AddItemsDialog({
  projectId,
  projectName,
  catalogue,
  names: given,
  members,
  onRetryCatalogue,
  onClose,
  onDone,
}: {
  projectId: string;
  projectName: string;
  catalogue: CatalogueState;
  names: Map<string, string>;
  /** What the project already holds: never counted as brought, never
   * sent again. */
  members: Members;
  onRetryCatalogue: () => void;
  onClose: () => void;
  /** The change landed: the home re-reads and states the outcome. */
  onDone: (outcome: string) => void;
}) {
  const [tab, setTab] = useState<Tab>("maps");
  const [query, setQuery] = useState("");
  const [selection, setSelection] = useState<Selection>(emptySelection);
  const [reads, setReads] = useState<Map<string, DepsRead>>(new Map());
  const [submitting, setSubmitting] = useState(false);
  const [refusal, setRefusal] = useState<RefusedFiling | null>(null);
  const inFlight = useRef(false);

  // A picker of one's own work: someone else's is not theirs to file.
  const me = useSignedInSqlName();
  // Two projects of one name are told apart in every line that names one.
  const facts = useProjectFacts(projectId);
  const apart = useToldApart(useMemo(() => [...(facts ?? [])].map(([id, fact]) => ({ id, ...fact })), [facts]));
  const names = useMemo(() => new Map([...given].map(([id, name]) => [id, nameWithMark(name, apart.get(id))])), [given, apart]);
  const lists = useMemo(
    () =>
      catalogue.status === "ready"
        ? pickerItems({ ...catalogue.value, projectId, names, me })
        : { maps: [], workflows: [], datasets: [] },
    [catalogue, projectId, names, me],
  );
  const shown = useMemo(() => searchItems(lists[tab], query), [lists, tab, query]);

  /** A picked map's or workflow's dependencies, read once and kept. */
  const ensureRead = useCallback((kind: PickKind, id: string) => {
    if (kind === "dataset") return;
    const key = readKey(kind, id);
    setReads((current) => {
      if (current.has(key)) return current;
      const next = new Map(current);
      next.set(key, { status: "pending" });
      return next;
    });
    void readJson<{ datasets: DependencyWire[] }>(
      kind === "map"
        ? `/api/maps/${id}/dependencies`
        : `/api/recipes/${id}/dependencies`,
      "list the datasets",
    )
      .then((body) => {
        setReads((current) => {
          const next = new Map(current);
          next.set(key, { status: "ready", deps: body.datasets });
          return next;
        });
      })
      .catch((e: unknown) => {
        setReads((current) => {
          const next = new Map(current);
          next.set(key, {
            status: "failed",
            error: e instanceof Error ? e.message : "The datasets couldn't be read.",
          });
          return next;
        });
      });
  }, []);

  const [displayed, setDisplayed] = useState<FilingBases>({});
  const toggle = (item: PickItem) => {
    const revision = item.kind === "map" ? item.map.editRevision : item.kind === "workflow" ? item.workflow.editRevision : null;
    if (revision) setDisplayed((current) => ({ ...current, [`${item.kind}:${item.id}`]: revision }));
    setRefusal(null);
    setSelection((current) => {
      const next: Selection = {
        maps: new Set(current.maps),
        workflows: new Set(current.workflows),
        datasets: new Set(current.datasets),
      };
      const set =
        item.kind === "map"
          ? next.maps
          : item.kind === "workflow"
            ? next.workflows
            : next.datasets;
      if (set.has(item.id)) set.delete(item.id);
      else set.add(item.id);
      return next;
    });
    ensureRead(item.kind, item.id);
  };

  // The composition keys reads by object; the model keys them by id, so
  // hand it the reads under the ids of the selected kinds.
  const readsById = useMemo(() => {
    const byId = new Map<string, DepsRead>();
    for (const id of selection.maps) {
      const r = reads.get(readKey("map", id));
      if (r) byId.set(id, r);
    }
    for (const id of selection.workflows) {
      const r = reads.get(readKey("workflow", id));
      if (r) byId.set(id, r);
    }
    return byId;
  }, [reads, selection]);
  const composed = useMemo(
    () => composeChange(selection, readsById, members, displayed),
    [selection, readsById, members, displayed],
  );
  /** What a pick brings, under the names of what brings it. */
  const along = useMemo(() => {
    const named = new Map([...lists.maps, ...lists.workflows].map((item) => [item.id, item.name]));
    return new Map([...comesWith(selection, readsById, composed.members)].map(([id, by]) => [id, by.map((one) => named.get(one) ?? one)]));
  }, [lists, selection, readsById, composed]);
  const picked =
    selection.maps.size + selection.workflows.size + selection.datasets.size;
  // Where the workflows are that move with a map, or with their own row.
  const workflowProject = useMemo(
    () => new Map(catalogue.status === "ready" ? catalogue.value.workflows.map((w) => [w.id, w.projectId]) : []),
    [catalogue],
  );
  /** The projects that lose a map or a workflow with this change. */
  const left = useMemo(() => {
    const maps = new Map(catalogue.status === "ready" ? catalogue.value.maps.map((m) => [m.id, m.projectId]) : []);
    const { addMaps = [], addRecipes = [] } = composed.members;
    const ids = [...addMaps.map((id) => maps.get(id)), ...addRecipes.map((id) => workflowProject.get(id))];
    return [...new Set(ids.filter((id) => id != null && id !== projectId))] as string[];
  }, [catalogue, composed, workflowProject, projectId]);
  const placeOf = usePlaces(projectId, facts, left, (id) => (id === projectId ? projectName : names.get(id)));
  const here = placeOf(projectId);
  const leaving = leavingLine(left.map(placeOf), here);
  /** Known of one's own project alone. */
  const alone = here.kind === "own" && !othersMayBeIn(here);
  const pendingReads = composed.blocked.filter(
    (id) => readsById.get(id)?.status !== "failed",
  ).length;
  const failedReads = composed.blocked.length - pendingReads;
  const canConfirm =
    picked > 0 && composed.blocked.length === 0 && !submitting;

  const confirm = useCallback(async () => {
    if (!canConfirm || inFlight.current) return;
    inFlight.current = true;
    setSubmitting(true);
    setRefusal(null);
    try {
      const response = await fetch(`/api/projects/${projectId}/members`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(membershipBody(composed)),
      });
      if (!response.ok) {
        setRefusal(await refusedFiling(response, projectId));
        inFlight.current = false;
        setSubmitting(false);
        return;
      }
      const total =
        composed.summary.maps +
        composed.summary.workflows +
        composed.summary.datasets +
        composed.summary.brought;
      onDone(`Added ${total} item${total === 1 ? "" : "s"} to ${projectName}.`);
    } catch (e) {
      setRefusal({ message: e instanceof Error ? e.message : "The change couldn't be applied.", gone: null });
      inFlight.current = false;
      setSubmitting(false);
    }
  }, [canConfirm, composed, projectId, projectName, onDone]);

  const isPicked = (item: PickItem) =>
    item.kind === "map"
      ? selection.maps.has(item.id)
      : item.kind === "workflow"
        ? selection.workflows.has(item.id)
        : selection.datasets.has(item.id);

  const subline = (item: PickItem): string | null => {
    const by = along.get(item.id);
    if (!isPicked(item) && !by) return null;
    const bits: string[] = by ? [`comes along with ${inOneBreath(by)}`] : [];
    if (item.kind !== "dataset" && item.where.length > 0) {
      bits.push(`moves out of ${item.where[0]}`);
    }
    if (item.kind !== "dataset" && !by) {
      const r = reads.get(readKey(item.kind, item.id));
      if (!r || r.status === "pending") bits.push("reading its datasets…");
      else if (r.status === "failed") bits.push(`its datasets couldn't be read: ${r.error}`);
      else {
        const along = bringAlong(item.kind, r.deps, members);
        const brought = broughtLine(along, (id) => {
          const from = workflowProject.get(id);
          return from ? whereNames([from], names)[0] : null;
        });
        if (brought) bits.push(brought);
        const out = staysOutLine(along.notYours);
        if (out) bits.push(out);
      }
    }
    if (item.kind === "dataset" && item.where.length > 0) {
      bits.push(`stays in ${item.where.join(", ")} too`);
    }
    return bits.length ? bits.join(" · ") : null;
  };

  return (
    <Dialog
      label={pickerTitle(projectName)}
      onClose={() => {
        if (!submitting) onClose();
      }}
      className={styles.dialog}
    >
      <div className={styles.head}>
        <strong>{pickerTitle(projectName)}</strong>
        <small>{PICKER_LINE}</small>
      </div>
      <Tabs
        group="add-items"
        label="What to add"
        className={styles.tabs}
        value={tab}
        onChange={(next) => {
          setTab(next);
          setQuery("");
        }}
        tabs={TABS.map((t) => ({
          ...t,
          label: (
            <>
              {t.label}
              {catalogue.status === "ready" && (
                <span className={styles.tabCount} data-tab-count={t.value}>
                  {lists[t.value].length}
                </span>
              )}
            </>
          ),
          name: t.label as string,
        }))}
      />
      <div className={styles.body}>
        <TextInput
          tier="place"
          className={styles.search}
          type="search"
          placeholder="Search…"
          aria-label={`Search ${TABS.find((t) => t.value === tab)!.label as string}`}
          value={query}
          accepted=""
          onChange={(e) => setQuery(e.target.value)}
        />
        <div className={styles.rows} data-picker-rows>
          {catalogue.status === "pending" && (
            <div className={styles.stateRow}>
              <Spinner />
              <span>Reading the workspace…</span>
            </div>
          )}
          {catalogue.status === "failed" && (
            <div className={styles.stateRow}>
              <ErrorNote message={catalogue.error} onRetry={onRetryCatalogue} />
            </div>
          )}
          {catalogue.status === "ready" && lists[tab].length === 0 && (
            <div className={styles.stateRow} data-picker-empty>
              {pickerEmptyLine(tab, !alone)}
            </div>
          )}
          {catalogue.status === "ready" && lists[tab].length > 0 && shown.length === 0 && (
            <div className={styles.stateRow} data-picker-empty>
              Nothing matches.
            </div>
          )}
          {shown.map((item) => {
            const sub = subline(item), brought = along.has(item.id);
            return (
              <label
                key={item.id}
                className={styles.row}
                data-picker-row={item.kind}
                data-picked={isPicked(item) || undefined}
                data-brought={brought || undefined}
              >
                <input
                  type="checkbox"
                  checked={isPicked(item) || brought}
                  disabled={submitting || brought}
                  onChange={() => toggle(item)}
                  aria-label={`Pick ${item.name}`}
                />
                {/* The tile (page 23): the kind for a map or workflow, the
                    geometry for a dataset. */}
                <span
                  className={styles.tile}
                  data-kind={
                    item.kind === "dataset"
                      ? geometryKind(item.table.geometryType, item.table.geometryColumn)
                      : item.kind
                  }
                  aria-hidden
                >
                  {item.kind === "dataset" ? (
                    <GeometryIcon
                      kind={geometryKind(item.table.geometryType, item.table.geometryColumn)}
                    />
                  ) : (
                    <KindIcon kind={item.kind} />
                  )}
                </span>
                <span className={styles.text}>
                  <b className={item.kind === "dataset" ? styles.dataset : undefined}>
                    {item.name}
                  </b>
                  <small>
                    <span data-picker-where>{whereLine(item.where)}</span>
                    <i>·</i>
                    {item.fact}
                  </small>
                  {sub && (
                    <small className={styles.sub} data-picker-sub>
                      {sub}
                    </small>
                  )}
                </span>
              </label>
            );
          })}
        </div>
        <AccessNote phrases={leaving} className={styles.leaving} />
        {refusal && (
          <div className={styles.refusal}>
            <ErrorNote message={refusal.message} onDismiss={() => setRefusal(null)}>
              {refusal.gone === "project" ? <Link className={styles.back} href={WAYS_BACK.project.href}>{WAYS_BACK.project.back}</Link> : null}
            </ErrorNote>
          </div>
        )}
      </div>
      <div className={styles.foot}>
        <span className={styles.status} data-picker-status>
          {pickerStatus(composed.summary)}
          {pendingReads > 0 && " · reading…"}
          {failedReads > 0 && " · a read failed"}
        </span>
        <Button variant="quiet" onClick={onClose} disabled={submitting}>
          Cancel
        </Button>
        <Button
          variant="primary"
          onClick={() => void confirm()}
          disabled={!canConfirm}
          busy={submitting}
        >
          {pickerLabel(composed.summary)}
        </Button>
      </div>
    </Dialog>
  );
}
