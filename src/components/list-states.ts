import { firstName } from "@/lib/first-name";
import { failureKind, saysNotFound, type FailureFacts, type FailureKind } from "./read-failure";
import { pickedProject, SCOPE_READS, unreachedProjects, type ProjectScope } from "./scope/model";
import type { KnownScopes } from "./scope/use-scope-world";
import type { Async } from "./ui/AsyncState";
import type { ListShown } from "./ui/ListArea";

/**
 * What a list page says in place of its list, page by page, and which of its
 * states it is in. The pages hand over what they know and the kit's block
 * draws the answer, so the words stand here once.
 */

interface PageWords {
  loading: string;
  failed: string;
  /** The heading over a search without a match, before what was typed. */
  none: string;
  noneInFilter: string;
  one: string;
  many: string;
  /** A list that holds nothing. The pages without one are never empty, or
   * say it in their own way. */
  empty?: { heading: string; sentence: string; add: string };
  /** The same behind the project filter. */
  scoped?: { inside: string; goes: string; outside: string; every: string; reached: string; all: string };
}

const WORDS = {
  maps: {
    loading: "Reading your maps…",
    failed: "Your maps didn't load",
    none: "No maps match",
    noneInFilter: "No maps match this filter",
    one: "map",
    many: "maps",
    empty: { heading: "No maps yet", sentence: "A map shows your data on a basemap. Style it, then share a link.", add: "New map" },
    scoped: {
      inside: "No maps in",
      goes: "A new map you make here goes into this project.",
      outside: "No maps outside a project",
      every: "Every map you can open is in a project.",
      reached: "Every map you can open is in a project you’re in, or in none.",
      all: "Show all maps",
    },
  },
  data: {
    loading: "Reading your tables…",
    failed: "Your data didn't load",
    none: "No data matches",
    noneInFilter: "No data matches this filter",
    one: "dataset",
    many: "datasets",
    empty: {
      heading: "No data yet",
      sentence: "Upload a file or import from a source. Your maps and workflows use what you add here.",
      add: "Add data",
    },
    scoped: {
      inside: "No data in",
      goes: "New data you add here goes into this project.",
      outside: "No data outside a project",
      every: "All the data you can open is in a project.",
      reached: "All the data you can open is in projects you’re in, or in none.",
      all: "Show all data",
    },
  },
  workflows: {
    loading: "Reading your workflows…",
    failed: "Your workflows didn't load",
    none: "No workflows match",
    noneInFilter: "No workflows match this filter",
    one: "workflow",
    many: "workflows",
    empty: { heading: "No workflows yet", sentence: "A workflow turns your data into new datasets, step by step.", add: "New workflow" },
    scoped: {
      inside: "No workflows in",
      goes: "A new workflow you make here goes into this project.",
      outside: "No workflows outside a project",
      every: "Every workflow you can open is in a project.",
      reached: "Every workflow you can open is in a project you’re in, or in none.",
      all: "Show all workflows",
    },
  },
  projects: {
    loading: "Reading your projects…",
    failed: "Your projects didn't load",
    none: "No projects match",
    noneInFilter: "No projects match this filter",
    one: "project",
    many: "projects",
    empty: {
      heading: "No projects yet",
      sentence: "A project keeps maps, data and workflows together. You can share it with other people.",
      add: "New project",
    },
  },
  connections: {
    loading: "Reading your connections…",
    failed: "Your connections didn't load",
    none: "No connections match",
    noneInFilter: "No connections match this filter",
    one: "connection",
    many: "connections",
    empty: {
      heading: "No connections yet",
      sentence: "Connect a PostGIS database, then import its tables into Data.",
      add: "Add connection",
    },
  },
  users: {
    loading: "Reading the users…",
    failed: "The users didn't load",
    none: "No users match",
    noneInFilter: "No users match this filter",
    one: "user",
    many: "users",
  },
  templates: {
    loading: "Reading the templates…",
    failed: "The templates didn't load",
    none: "No templates match",
    noneInFilter: "No templates match this filter",
    one: "template",
    many: "templates",
  },
} satisfies Record<string, PageWords>;

export type ListPage = keyof typeof WORDS;

const HAPPENED: Record<FailureKind, string> = {
  silent: "The server can't be reached. Check your connection, then try again.",
  busy: "The server is busy. Try again in a moment.",
  slow: "The server did not answer in time. Try again in a moment.",
  other: "Something went wrong on the server. Try again in a moment.",
};

/** Where a list page stands. */
export interface ListAt {
  /** The list's read; pending too while the page cannot draw it yet. */
  read: Async<unknown>;
  /** How many the list holds, in the picked project where one is picked. */
  held: number;
  /** How many the search and the filter leave. */
  left: number;
  query: string;
  /** A filter chip other than All is on. */
  chip?: boolean;
  /** A rule keeps the person from adding here. */
  heldBack?: boolean;
  /** On a page with the project filter: what is picked, its name once it is
   * known, whether one may only view it, whether its owner's account is
   * deactivated so that nobody can add to it, that owner's name, and whether
   * the whole list holds anything. */
  scope?: { picked: ProjectScope; name: string | null; viewOnly: boolean; frozen: boolean; frozenBy: string | null; elsewhere: boolean };
}

/** What the project filter knows, as the list's place needs it. */
export function scopeAt(picked: ProjectScope, known: KnownScopes<unknown>): NonNullable<ListAt["scope"]> {
  const project = pickedProject(picked, known.projects);
  return {
    picked,
    name: project?.name ?? null,
    viewOnly: project?.role === "viewer",
    frozen: project?.ownerDeactivated === true,
    frozenBy: project?.ownerDeactivated ? (project.owner?.name ?? null) : null,
    elsewhere: (known.all?.length ?? 0) > 0,
  };
}

/**
 * What the list's place shows: that it loads, then that it failed, then that
 * it holds nothing, whatever is typed in the search, then that nothing
 * matches, and else the list.
 */
export function listShown(page: ListPage, at: ListAt): ListShown {
  const words: PageWords = WORDS[page];
  if (at.read.status === "pending") return { is: "loading", sentence: words.loading };
  if (at.read.status === "failed") {
    if (words.scoped && isGone(at.scope?.picked, at.read.failure)) {
      return {
        is: "empty",
        heading: "This project can't be opened",
        sentence: "It was deleted, or it is no longer shared with you.",
        button: { does: "all", says: words.scoped.all },
      };
    }
    return didNotCome(words.failed, at.read);
  }
  if (at.held === 0) return words.empty ? emptyList(words, words.empty, at) : { is: "list" };
  return at.left === 0 ? noMatch(words, at) : { is: "list" };
}

/** What stands in a map's place, for who builds it and who views it, until the
 * map is there. */
export function openingShown(read: Async<unknown>): ListShown {
  if (read.status === "pending") return { is: "loading", sentence: "Opening the map…" };
  return read.status === "failed" ? didNotCome("This map didn’t open", read) : { is: "list" };
}

/**
 * What stands in the list of tables a layer can come from, once it is read:
 * `all` counts every table one can reach, `offered` those in what the project
 * filter picks, before anything is searched for. With none at all the way on
 * is to bring one in; behind the filter it is every table.
 */
export function tablesShown(picked: ProjectScope, project: string | null, all: number, offered: number): ListShown {
  if (all === 0) {
    return {
      is: "empty",
      heading: "No tables yet",
      sentence: "Upload a file, or take open data from Overture Maps or OpenStreetMap.",
      button: { does: "add", says: "Upload a file" },
    };
  }
  if (offered > 0) return { is: "list" };
  const button = { does: "all", says: "Show all tables" } as const;
  if (picked.kind === "none") return { is: "empty", heading: "Every table is in a project", button };
  if (picked.kind === "unreached") return { is: "empty", sentence: `No tables in ${unreachedProjects(1)}.`, button };
  return { is: "empty", heading: `No tables in ${project ?? "this project"}`, sentence: "Your other tables are not in this project.", button };
}

function didNotCome(heading: string, read: Extract<Async<unknown>, { status: "failed" }>): ListShown {
  return {
    is: "failed",
    heading,
    sentence: HAPPENED[failureKind(read.failure)],
    button: { does: "again", says: "Try again" },
    detail: serverWords(read.error, read.failure),
  };
}

/** A project that is gone, or is no longer shared: the picked list's own
 * refusal. An address that names no project never had one, whatever failed. */
function isGone(picked: ProjectScope | undefined, failure: FailureFacts | undefined): boolean {
  if (picked?.kind === "invalid") return true;
  return picked?.kind === "project" && failure?.request === SCOPE_READS.picked && saysNotFound(failure);
}

/** The server's own words, or its status when it sent none. Nothing when it
 * did not answer. */
function serverWords(sentence: string, failure: FailureFacts | undefined): string | null {
  if (!failure) return sentence;
  return failure.status === null ? null : (failure.words ?? `Request failed (${failure.status})`);
}

const VIEWER_HERE = "You are a Viewer here.";

function emptyList(words: PageWords, empty: NonNullable<PageWords["empty"]>, at: ListAt): ListShown {
  const add = at.heldBack ? undefined : ({ does: "add", says: empty.add } as const);
  const { scoped } = words;
  if (scoped && at.scope?.picked.kind === "project") {
    const heading = `${scoped.inside} ${at.scope.name ?? "this project"} yet`;
    if (at.scope.frozenBy !== null) {
      return { is: "empty", heading, sentence: `${firstName(at.scope.frozenBy)}’s account is deactivated, so nobody can add to this project.` };
    }
    return at.scope.viewOnly
      ? { is: "empty", heading, sentence: at.scope.frozen ? VIEWER_HERE : `${VIEWER_HERE} Editors can add to it.` }
      : { is: "empty", heading, sentence: scoped.goes, button: add };
  }
  if (scoped && at.scope?.picked.kind === "none" && at.scope.elsewhere) {
    return { is: "empty", heading: scoped.outside, sentence: scoped.every, button: add };
  }
  // Nothing can be added there, so the way on is the whole list.
  if (scoped && at.scope?.picked.kind === "unreached" && at.scope.elsewhere) {
    return { is: "empty", heading: `${scoped.inside} ${unreachedProjects(1)}`, sentence: scoped.reached, button: { does: "all", says: scoped.all } };
  }
  return { is: "empty", heading: empty.heading, sentence: empty.sentence, button: add };
}

function noMatch(words: PageWords, { query, chip, held }: ListAt): ListShown {
  const typed = query.trim();
  const back = `to see ${held === 1 ? `the only ${words.one}` : `all ${held} ${words.many}`}.`;
  if (typed === "") {
    return { is: "none", heading: words.noneInFilter, sentence: `Clear the filter ${back}`, button: { does: "clear", says: "Clear filter" } };
  }
  return {
    is: "none",
    heading: words.none,
    typed,
    sentence: `Check the spelling, or clear the search ${chip ? "and the filter " : ""}${back}`,
    button: { does: "clear", says: chip ? "Clear search and filters" : "Clear search" },
  };
}
