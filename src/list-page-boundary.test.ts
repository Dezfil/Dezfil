import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The list pages. A list with nothing to show is drawn in one place and one
 * way: the kit's block says that it loads, holds nothing, did not load or
 * has no match, centred under a toolbar that never moves
 * (src/components/ui/ListArea.tsx). A page that draws a line, a note or a
 * tile of its own for one of these brings back four looks in four places.
 *
 * The check names every page of the workspace, so a new list cannot join
 * unseen, and reads the seven list pages for
 *
 *   - the small loading line and the failure note that go with it, or one
 *     of the page's own;
 *   - a note that offers to try the list again;
 *   - a loose line that says nothing matches;
 *   - the New tile standing in for an empty list;
 *   - the narrowed count handed to the heading, which pushes the toolbar
 *     down while one types;
 *   - no block at all.
 *
 * It reads text, not meaning: a count worked out in a helper is not hunted.
 * The list below is compared both ways, so a place it does not name fails,
 * and so does a row nothing answers to any more.
 */

const COMPONENTS = "src/components/";
const WORKSPACE = "src/app/(workspace)";

/** Every page of the workspace: the list it draws, or why it is none. */
const PAGES: Record<string, { list: string } | { why: string }> = {
  "/maps": { list: "MapsScreen" },
  "/data": { list: "TablesScreen" },
  "/workflows": { list: "WorkflowsScreen" },
  "/projects": { list: "ProjectsScreen" },
  "/connections": { list: "connections/ConnectionsLedger" },
  "/users": { list: "users/UsersScreen" },
  "/templates": { list: "templates/TemplatesScreen" },
  "/": { why: "Home: a few of everything, with states of its own" },
  "/projects/[id]": { why: "one project" },
  "/maps/[id]": { why: "one map" },
  "/workflows/[id]": { why: "one workflow" },
  "/tables/[name]": { why: "one dataset" },
  "/connections/[id]": { why: "one connection" },
  "/connections/new": { why: "a form" },
  "/templates/[id]": { why: "one template" },
  "/sql": { why: "the SQL page, whose lists are panels" },
  "/settings/[[...tab]]": { why: "Settings" },
  "/developer": { why: "the API's reference" },
};
/** What a page draws of its own. A row with a reason stays; one without
 * goes when its page moves to the block. */
const ALLOWED: { page: string; what: string; why?: string }[] = [
  { page: "MapsScreen", what: "the small loading line and failure note" },
  { page: "MapsScreen", what: "a loose line that nothing matches" },
  { page: "MapsScreen", what: "the New tile for an empty list" },
  { page: "MapsScreen", what: "the narrowed count under the title" },
  { page: "MapsScreen", what: "no block" },
  { page: "TablesScreen", what: "the small loading line and failure note" },
  { page: "TablesScreen", what: "a loose line that nothing matches" },
  { page: "TablesScreen", what: "the New tile for an empty list" },
  { page: "TablesScreen", what: "the narrowed count under the title" },
  { page: "TablesScreen", what: "no block" },
  { page: "WorkflowsScreen", what: "the small loading line and failure note" },
  { page: "WorkflowsScreen", what: "a loose line that nothing matches" },
  { page: "WorkflowsScreen", what: "the New tile for an empty list" },
  { page: "WorkflowsScreen", what: "the narrowed count under the title" },
  { page: "WorkflowsScreen", what: "no block" },
  { page: "ProjectsScreen", what: "the small loading line and failure note" },
  { page: "ProjectsScreen", what: "a loose line that nothing matches" },
  { page: "ProjectsScreen", what: "the New tile for an empty list" },
  { page: "ProjectsScreen", what: "the narrowed count under the title" },
  { page: "ProjectsScreen", what: "no block" },
  { page: "connections/ConnectionsLedger", what: "the small loading line and failure note" },
  { page: "connections/ConnectionsLedger", what: "a loose line that nothing matches" },
  { page: "connections/ConnectionsLedger", what: "the New tile for an empty list" },
  { page: "connections/ConnectionsLedger", what: "the narrowed count under the title" },
  { page: "connections/ConnectionsLedger", what: "no block" },
  { page: "users/UsersScreen", what: "a loading line" },
  { page: "users/UsersScreen", what: "a note that tries the list again" },
  { page: "users/UsersScreen", what: "a loose line that nothing matches" },
  { page: "users/UsersScreen", what: "no block" },
  { page: "templates/TemplatesScreen", what: "the small loading line and failure note" },
  { page: "templates/TemplatesScreen", what: "a loose line that nothing matches" },
  { page: "templates/TemplatesScreen", what: "no block" },
];

/** The source without its comments. */
const bare = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[\s{(])\/\/.*$/gm, "$1");

/** Each `<Name …>` tag of the source, to its own closing bracket. */
function tags(source: string, name: string): string[] {
  const out: string[] = [];
  for (const { index } of source.matchAll(new RegExp(`<${name}\\b`, "g"))) {
    let depth = 0;
    let at = index;
    for (; at < source.length; at += 1) {
      if (source[at] === "{") depth += 1;
      else if (source[at] === "}") depth -= 1;
      else if (source[at] === ">" && depth === 0 && source[at - 1] !== "=") break;
    }
    out.push(source.slice(index, at + 1));
  }
  return out;
}

/** What a list page draws of its own for a list with nothing to show. */
function own(source: string): string[] {
  const text = bare(source);
  const found = new Set<string>();
  if (/<AsyncState\b/.test(text)) found.add("the small loading line and failure note");
  if (/>\s*(Loading|Reading)\b[^<{]*…/.test(text) || /<Spinner\b/.test(text)) found.add("a loading line");
  for (const note of tags(text, "ErrorNote")) {
    if (/\bonRetry=/.test(note) && !/\btone="warn"/.test(note)) found.add("a note that tries the list again");
  }
  if (/\b(gallery|styles)\.empty\b/.test(text) || /\bNo (one|[a-z]+) match(es)?\b/.test(text)) found.add("a loose line that nothing matches");
  if (/\bemptyAction\b/.test(text)) found.add("the New tile for an empty list");
  if (tags(text, "ListHeading").some((heading) => /\bshown/i.test(heading))) found.add("the narrowed count under the title");
  if (!/<ListArea\b/.test(text)) found.add("no block");
  return [...found];
}

const read = (component: string) => readFileSync(`${COMPONENTS}${component}.tsx`, "utf8");
const files = (dir: string): string[] => readdirSync(dir, { recursive: true, encoding: "utf8" }).map((f) => f.split(path.sep).join("/"));
const lists = Object.values(PAGES).flatMap((page) => ("list" in page ? [page.list] : []));

describe("the list pages", () => {
  it("are named among all the workspace's pages", () => {
    const routes = files(WORKSPACE).filter((f) => /(^|\/)page\.tsx$/.test(f)).map((f) => `/${f.replace(/\/?page\.tsx$/, "")}`);
    expect(routes.sort()).toEqual(Object.keys(PAGES).sort());
    for (const [route, page] of Object.entries(PAGES)) {
      if ("list" in page) expect(readFileSync(`${WORKSPACE}${route}/page.tsx`, "utf8"), route).toContain(`"@/components/${page.list}"`);
    }
  });

  it("are all that stands under their one heading", () => {
    const headed = files(COMPONENTS)
      .filter((f) => f.endsWith(".tsx") && !f.endsWith(".test.tsx") && /<ListHeading\b/.test(bare(readFileSync(COMPONENTS + f, "utf8"))))
      .map((f) => f.replace(/\.tsx$/, ""));
    expect(headed.sort()).toEqual([...lists].sort());
  });

  it("draw nothing of their own for a list with nothing to show", () => {
    const found = lists.flatMap((page) => own(read(page)).map((what) => `${page}: ${what}`));
    expect(found.sort()).toEqual(ALLOWED.map((row) => `${row.page}: ${row.what}`).sort());
  });
});

/* ---- seeds: each old look put back on a page that is right, and what the check says ---- */

const PAGE = `
export function ThingsScreen() {
  return (
    <div>
      {/* No things match: the block says it. */}
      <ListHeading title="Things" line={line} action={{ label: "New thing", onClick: () => make() }} />
      {note && <ErrorNote message={note} onDismiss={() => setNote(null)} />}
      {behind && <ErrorNote tone="warn" message="The folders are behind." onRetry={() => read()} />}
      <ListArea shows={shows} onRetry={retry}>
        <div className={gallery.grid}>{shown.map((t) => <Card key={t.id} thing={t} />)}</div>
      </ListArea>
    </div>
  );
}`;
const seeded = (seed: string) => own(PAGE.replace("<ListArea", `${seed}\n      <ListArea`));

describe("what the check catches", () => {
  it("passes a page that leaves its states to the block", () => {
    expect(own(PAGE)).toEqual([]);
  });

  it("a loading line, the small one of the kit and one of the page's own", () => {
    expect(seeded(`<AsyncState state={state} pendingLabel="Reading your things…">{() => null}</AsyncState>`)).toEqual(["the small loading line and failure note"]);
    expect(seeded(`{!data && <p role="status">Loading things…</p>}`)).toEqual(["a loading line"]);
    expect(seeded(`<p><Spinner size={12} /></p>`)).toEqual(["a loading line"]);
  });

  it("an empty tile", () => {
    expect(seeded(`<div className={gallery.emptyAction}>{newTile}</div>`)).toEqual(["the New tile for an empty list"]);
  });

  it("a failure band", () => {
    expect(seeded(`<ErrorNote message={failure} onRetry={() => { if (a > b) retry(); }} />`)).toEqual(["a note that tries the list again"]);
  });

  it("a loose line that nothing matches", () => {
    expect(seeded(`<p className={gallery.empty}>Nothing here.</p>`)).toEqual(["a loose line that nothing matches"]);
    expect(seeded(`<p className={styles.quiet}>\n        No things match. Clear the search.\n      </p>`)).toEqual(["a loose line that nothing matches"]);
  });

  it("the narrowed count under the title", () => {
    expect(own(PAGE.replace("line={line}", "line={headingLine({ total, shownCount: shown.length })}"))).toEqual(["the narrowed count under the title"]);
  });

  it("a page without the block", () => {
    expect(own(PAGE.replaceAll("ListArea", "div"))).toEqual(["no block"]);
  });
});
