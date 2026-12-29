import { readRecipes, type MapOverview, type TableListing } from "../api";
import { failureFacts, readJson, readList, saysNotFound, type FailureFacts } from "../read-failure";
import { meantWords, refusedOutright } from "../sharing/share-acts";
import { listNames } from "../sharing/share-model";

/**
 * Leaving a project somebody else owns: what it costs, what became of it and
 * what the page says afterwards.
 */

/* ---- what became of it ---- */

export type Departure =
  | { is: "left" }
  /** Still in it, with the server's own reason where it gave one. */
  | { is: "still"; why: string | null }
  /** Nobody can tell from here. */
  | { is: "unknown" };

/** Leave, and find out what became of it. Where the server broke or its
 * answer got lost, leaving may have worked all the same: the project is asked
 * for, and one that is no longer there was left. */
export async function leaveProject(projectId: string): Promise<Departure> {
  let facts: FailureFacts | undefined;
  try {
    await readJson("leave the project", `/api/projects/${projectId}/leave`, { method: "POST" });
    return { is: "left" };
  } catch (cause) {
    facts = failureFacts(cause);
  }
  // Out of it already, by an earlier press whose answer got lost or by the
  // owner's hand.
  if (saysNotFound(facts)) return { is: "left" };
  if (refusedOutright(facts)) return { is: "still", why: meantWords(facts) };
  try {
    await readJson("load the project", `/api/projects/${projectId}`, { cache: "no-store" });
    return { is: "still", why: meantWords(facts) };
  } catch (cause) {
    return saysNotFound(failureFacts(cause)) ? { is: "left" } : { is: "unknown" };
  }
}

/** What the dialog says of a leaving that did not go through. */
export function notLeftWords(projectName: string, departure: Exclude<Departure, { is: "left" }>): string {
  return departure.is === "unknown"
    ? "Couldn’t confirm that you left. Check your connection, then try again."
    : `You’re still in ${projectName}. ${departure.why ?? "Leaving it didn’t work, so try again."}`;
}

/* ---- what the page says afterwards ---- */

/** A note on a page about projects, with the page it leads to. */
export interface ProjectNote {
  text: string;
  open?: { label: string; href: string };
}

type Filed = { projectId?: string | null; owner?: { sqlName: string } };
type FiledWorld = {
  maps: readonly Filed[];
  workflows: readonly Filed[];
  tables: readonly { projectIds?: string[]; owner?: { sqlName: string } }[];
};

const PAGES = [
  { name: "Maps", href: "/maps" },
  { name: "Workflows", href: "/workflows" },
  { name: "Data", href: "/data" },
] as const;
export type OwnPage = (typeof PAGES)[number];

/** The pages that still show the reader's own work in a project once they
 * have left it. */
export function ownPages(world: FiledWorld, projectId: string, me: string | null): OwnPage[] {
  if (me === null) return [];
  const own = (item: Filed) => item.projectId === projectId && item.owner?.sqlName === me;
  const there = [
    world.maps.some(own),
    world.workflows.some(own),
    world.tables.some((t) => !!t.projectIds?.includes(projectId) && t.owner?.sqlName === me),
  ];
  return PAGES.filter((_, i) => there[i]);
}

export function leftNote(projectName: string, pages: readonly OwnPage[]): ProjectNote {
  const left = `You left ${projectName}.`;
  if (pages.length === 0) return { text: left };
  return {
    text: `${left} Your own work stays in it, and you still find it in ${listNames(pages.map((p) => p.name))}.`,
    open: { label: `Open ${pages[0].name}`, href: pages[0].href },
  };
}

/* ---- what it costs ---- */

/** Whether the project holds data of somebody else that no other project
 * shares with the reader. A listing names only the projects they are in. */
export function sharesOnlyHere(
  tables: readonly Pick<TableListing, "projectIds" | "owner">[],
  projectId: string,
  me: string | null,
): boolean {
  return me !== null && tables.some((t) => t.owner.sqlName !== me && onlyIn(projectId, t.projectIds));
}

const onlyIn = (projectId: string, projectIds: readonly string[]) => projectIds.length === 1 && projectIds[0] === projectId;

/** One dataset a map or workflow uses, as its dependencies answer it. */
interface Dependency {
  owned: boolean;
  projectIds: string[];
  producer: { id: string } | null;
}

/** How many of the reader's own items are asked at a time: each answer has
 * the server read every layer or step. */
const AT_ONCE = 4;

/**
 * The reader's own maps and workflows that use data only this project shares
 * with them, wherever those are filed, told as they are found and always in
 * the same order: the project's own first. What cannot be read is left out,
 * and an abort ends it.
 */
export async function findLosses(
  projectId: string,
  me: string,
  signal: AbortSignal,
  onFound: (names: string[]) => void,
): Promise<void> {
  const [maps, workflows] = await Promise.all([
    readList<MapOverview>("load the maps", "/api/maps", undefined, { cache: "no-store", signal }).catch(() => []),
    readRecipes("workflow").catch(() => []),
  ]);
  const items = [
    ...maps.filter((m) => m.layerCount > 0).map((m) => ({ ...m, reads: `/api/maps/${m.id}/dependencies` })),
    ...workflows.filter((w) => w.steps.length > 0).map((w) => ({ ...w, reads: `/api/recipes/${w.id}/dependencies` })),
  ]
    .filter((item) => item.owner?.sqlName === me)
    .sort((a, b) => Number(b.projectId === projectId) - Number(a.projectId === projectId));

  const loses = new Set<string>();
  let next = 0;
  const ask = async () => {
    while (!signal.aborted && next < items.length) {
      const item = items[next++];
      let datasets: Dependency[];
      try {
        datasets = await readList<Dependency>("read its data", item.reads, "datasets", { cache: "no-store", signal });
      } catch {
        continue;
      }
      // A workflow's own result that somebody else calculated is no data it
      // reads.
      const uses = (d: Dependency) => !d.owned && d.producer?.id !== item.id && onlyIn(projectId, d.projectIds);
      if (signal.aborted || !datasets.some(uses)) continue;
      loses.add(item.id);
      onFound(items.filter((i) => loses.has(i.id)).map((i) => i.name));
    }
  };
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, items.length) }, ask));
}

/** What the reader's own work loses, `who` the part that names it. */
export function lossWords(names: readonly string[]): { who: string; named: boolean; rest: string } {
  const named = names.length < 4;
  return {
    who: named ? listNames(names) : `${names.length} of your maps and workflows`,
    named,
    rest: `${names.length === 1 ? "uses" : "use"} data that only this project shares with you, so you will lose it there.`,
  };
}
