import { mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { act, useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dispatchAssistantTestRoute } from "@/lib/assistant/testing/route-dispatch";
import { resetQueryInstance } from "@/lib/duckdb";
import { ingestFile } from "@/lib/ingest/ingest";
import { createLayer } from "@/lib/layer-service";
import { createMap } from "@/lib/map-service";
import { getAccount } from "@/lib/metadata/accounts";
import { closeMetadataDb, metadataDb } from "@/lib/metadata/db";
import { fileMap, fileRecipe } from "@/lib/metadata/projects";
import { addStep, createRecipe } from "@/lib/metadata/recipes";
import { readDocumentRevision } from "@/lib/metadata/revisions";
import { testAccountRequest, testAccountScope } from "@/lib/test-support/accounts";
import { fileDataset, shareProject } from "@/lib/test-support/sharing";
import { resetTileBuilds, tileBuildsSettled } from "@/lib/tiles/build";
import { SignedIn } from "../sharing/signed-in";
import { installDomHost, type HostElement } from "../testing/dom-host";
import { takeOutPlaces, type TakeOutPlace, type TakeOutSubject } from "./take-out-model";
import { useTakeOut } from "./use-take-out";

/**
 * Taking something out of a project on a page, through the routes: the
 * question as each person reads it, the note afterwards and its Undo.
 *
 * Pat owns Survey. Ada, an Editor there, filed the map Crossings, the
 * workflow Cleaning and the dataset roads in it. Ada has a map of her own that
 * uses roads and is in no project; Pat has one too, in Survey. Each reads the
 * other's only where it is in Survey, so the whole question is compared.
 */

const initialDir = process.env.DEZFIL_DATA_DIR!, origin = "http://127.0.0.1:3218";
const PEOPLE = { pat: "Pat Olsen", ada: "Ada Brink" };
type Person = keyof typeof PEOPLE;
let directory: string, M: string, W: string, D: string;
let host: ReturnType<typeof installDomHost>, page: HostElement, root: ReturnType<typeof createRoot>;
let tell: (text: string) => void;
let here: Person, moved: unknown[], now: string[] | undefined, rereading: Promise<boolean>, press: (subject: TakeOutSubject, places: TakeOutPlace[]) => void;

beforeEach(async () => {
  directory = await mkdtemp(path.join(initialDir, "take-out-"));
  vi.stubEnv("DEZFIL_DATA_DIR", directory); vi.stubEnv("PORT", "3218");
  closeMetadataDb(); resetQueryInstance(); resetTileBuilds();
  for (const [id, name] of Object.entries(PEOPLE)) {
    testAccountScope(undefined, id);
    metadataDb().prepare("UPDATE accounts SET name = ? WHERE id = ?").run(name, id);
  }
  const ada = testAccountScope(undefined, "ada"), pat = testAccountScope(undefined, "pat");
  const file = path.join(directory, "roads.csv");
  await writeFile(file, "name,lon,lat\nA,1,2\n");
  D = (await ingestFile(ada, file, "roads.csv")).id;
  shareProject("pat", "Survey", [["ada", "editor"]], [D]);
  shareProject("pat", "Elsewhere", []);
  const map = async (who: Person, name: string, projectId?: string) => {
    const scope = who === "ada" ? ada : pat, id = createMap(scope, name, projectId).id;
    await createLayer(scope, id, { name: "Roads", sql: `SELECT * FROM ${who === "ada" ? "roads" : `${getAccount("ada")!.sqlName}.roads`}` }, { expectedRevision: readDocumentRevision({ kind: "map", id })?.editRevision });
    return id;
  };
  M = await map("ada", "Crossings", "Survey");
  await map("ada", "Ada alone");
  await map("pat", "Pat alone");
  W = createRecipe(ada, "Cleaning").id;
  fileRecipe(W, "Survey");
  addStep(W, { operation: "sql_step", parameters: { sql: "SELECT * FROM roads", name: "cleaned" } });

  moved = []; now = undefined; rereading = Promise.resolve(true);
  host = installDomHost();
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) =>
    dispatchAssistantTestRoute(testAccountRequest(new Request(origin + String(input), init), undefined, here)));
  page = host.document.createElement("div");
  host.document.body.appendChild(page);
  root = createRoot(page as unknown as Element);
});
afterEach(async () => {
  act(() => root.unmount()); host.uninstall();
  await tileBuildsSettled();
  vi.unstubAllGlobals(); vi.unstubAllEnvs();
  closeMetadataDb(); resetQueryInstance(); resetTileBuilds();
  await rm(directory, { recursive: true, force: true });
});

function Page() {
  const title = useRef<HTMLHeadingElement>(null);
  const takeOut = useTakeOut({ landing: title, whereNow: () => now, onMoved: (subject, change) => { moved.push([subject.id, change]); return rereading; } });
  useEffect(() => { press = takeOut.ask; tell = takeOut.tell; });
  return <><h1 ref={title}>Page</h1>{takeOut.note}{takeOut.question}</>;
}
const settle = () => act(async () => { for (let i = 0; i < 40; i++) await new Promise((done) => setTimeout(done, 5)); });
const text = (node: { textContent: string } | null) => node?.textContent.replace(/\s+/g, " ").trim() ?? null;
const all = (selector: string) => host.document.body.querySelectorAll(selector);
const button = (label: string) => all("button").find((b) => (b.getAttribute("aria-label") ?? b.textContent.trim()) === label);
const click = async (label: string) => { await act(async () => button(label)!.click()); await settle(); };
const SURVEY: TakeOutPlace = { id: "Survey", name: "Survey" };
async function ask(person: Person, kind: TakeOutSubject["kind"], places = [SURVEY]) {
  here = person;
  const label = (id: Person) => ({ name: PEOPLE[id], sqlName: getAccount(id)!.sqlName });
  await act(async () => root.render(<SignedIn account={label(person)}><Page /></SignedIn>));
  const [id, name] = { map: [M, "Crossings"], workflow: [W, "Cleaning"], dataset: [D, "roads"] }[kind];
  await act(async () => press({ kind, id, name, owner: person === "ada" ? null : label("ada") }, places));
  await settle();
}
/** Everything the question says: its title, its sentences and the list. */
const question = () => {
  const box = all('[role="dialog"]')[0];
  return box ? [text(box.querySelector("strong")), ...box.querySelectorAll("p").map(text), ...box.querySelectorAll("li").map((row) => row.querySelectorAll("span").filter((one) => one.querySelectorAll("span").length === 0 && text(one)).map(text).join(" · "))] : null;
};
const USES = "Maps and workflows you can open that use it:";
const focused = () => text(host.document.activeElement);
const says = () => all('[role="status"]').map(text), alerts = () => all('[role="alert"]').map((one) => text(one.querySelector("p")));
const placed = (kind: "map" | "workflow" | "dataset") => metadataDb().prepare(kind === "dataset" ? "SELECT project_id FROM project_datasets WHERE table_id = ?" : `SELECT project_id FROM ${kind === "map" ? "maps" : "recipes"} WHERE id = ?`)
  .all(kind === "dataset" ? D : kind === "map" ? M : W).map((row) => (row as { project_id: string | null }).project_id);

const ENDS = "People who rely on this project may no longer be able to open it.";

describe("the question before a dataset goes", () => {
  it("lists for its owner every map and workflow of theirs that uses it, and names nobody else's", async () => {
    await ask("ada", "dataset");
    expect(question()).toEqual(["Take roads out of Survey?", `${ENDS} Nothing is deleted: the dataset stays yours, and stays in any other project it is in.`,
      USES, "Ada alone · Map", "Crossings · Map", "Cleaning · Workflow"]);
  });

  it("lists for the project's owner what they can open, and says no more of the rest than for the owner", async () => {
    await ask("pat", "dataset");
    expect(question()).toEqual(["Take roads out of Survey?", `${ENDS} Nothing is deleted: the dataset stays Ada’s, and stays in any other project it is in. You can’t put it back yourself.`,
      USES, "Crossings · Map", "Pat alone · Map", "Cleaning · Workflow"]);
  });
});

it("gives its place to what the page tells next about a project, and takes it back", async () => {
  await ask("ada", "map");
  await click("Take it out");
  await act(async () => tell("Crossings added to Survey."));
  expect([says(), button("Undo")]).toEqual([["Crossings added to Survey."], undefined]);
  await click("Dismiss");
  expect(says()).toEqual([]);
  await act(async () => tell("Crossings added to Survey."));
  metadataDb().prepare("UPDATE maps SET project_id = 'Survey' WHERE id = ?").run(M);
  await ask("ada", "map");
  await click("Take it out");
  expect(says()).toEqual(["Crossings taken out of Survey."]);
});

describe("Undo", () => {
  it.each(["map", "workflow", "dataset"] as const)("puts one's own %s back", async (kind) => {
    const name = { map: "Crossings", workflow: "Cleaning", dataset: "roads" }[kind];
    await ask("ada", kind);
    await click("Take it out");
    expect(question()).toBeNull();
    expect(placed(kind)).toEqual(kind === "dataset" ? [] : [null]);
    expect([says(), focused()]).toEqual([[`${name} taken out of Survey.`], "Undo"]);
    await click("Undo");
    expect(placed(kind)).toEqual(["Survey"]);
    expect([says(), button("Undo"), focused()]).toEqual([[`${name} is back in Survey.`], undefined, "Page"]);
    const id = { map: M, workflow: W, dataset: D }[kind];
    expect(moved).toEqual([[id, { left: "Survey" }], [id, { back: "Survey" }]]);
  });

  it.each(["map", "workflow", "dataset"] as const)("is not offered to the project's owner for somebody else's %s", async (kind) => {
    await ask("pat", kind);
    expect(question()![1]).toMatch(/You can’t put it back yourself\.$/);
    await click("Take it out");
    expect(placed(kind)).toEqual(kind === "dataset" ? [] : [null]);
    expect([says(), button("Undo"), focused()]).toEqual([[`${{ map: "Crossings", workflow: "Cleaning", dataset: "roads" }[kind]} taken out of Survey.`], undefined, "Page"]);
  });

  // Whatever the reason, the page knows only that it is too late.
  it.each<[string, () => void]>([
    ["the thing was moved", () => { fileMap(M, "Survey"); fileMap(M, null); }],
    ["one may only look at the project", () => { metadataDb().prepare("UPDATE project_people SET role = 'viewer' WHERE account_id = 'ada'").run(); }],
    ["one is not in the project any more", () => { metadataDb().prepare("DELETE FROM project_people WHERE account_id = 'ada'").run(); }],
  ])("says that it is too late once %s, and changes nothing", async (_, since) => {
    await ask("ada", "map");
    await click("Take it out");
    since();
    await click("Undo");
    expect(alerts()).toEqual(["It can’t be put back any more. Nothing changed."]);
    expect([says(), button("Undo"), placed("map")]).toEqual([[], undefined, [null]]);
    // Where it is now is news to the page, which reads its list again.
    expect(moved).toEqual([[M, { left: "Survey" }], [M, null]]);
  });

  it("reads nothing again where it was only the server that did not answer", async () => {
    await ask("ada", "map");
    await click("Take it out");
    vi.stubGlobal("fetch", async () => { throw new TypeError("Failed to fetch"); });
    await click("Undo");
    expect([moved, !!button("Undo")]).toEqual([[[M, { left: "Survey" }]], true]);
  });

  it("is withdrawn as soon as the page sees the thing in a project again", async () => {
    await ask("ada", "map");
    await click("Take it out");
    expect(button("Undo")).toBeTruthy();
    now = ["Elsewhere"];
    await act(async () => root.render(<SignedIn account={null}><Page /></SignedIn>));
    expect(button("Undo")).toBeUndefined();
  });
});

it("offers Undo while the page still shows the thing where it was, until it has read again", async () => {
  let read = (worked: boolean) => { void worked; };
  rereading = new Promise((resolve) => { read = resolve; });
  now = ["Survey"];
  await ask("ada", "map");
  await click("Take it out");
  expect([!!button("Undo"), focused()]).toEqual([true, "Undo"]);
  // Read again, it is in Survey: somebody put it back since.
  read(true);
  await settle();
  expect(button("Undo")).toBeUndefined();
});

/** The whole of the question's buttons. */
const buttons = () => all('[role="dialog"]')[0]?.querySelectorAll("button").map((one) => [text(one), one.hasAttribute("disabled")]);
const GONE = "This map is no longer available here.";

describe("a thing that is not there to take out any more", () => {
  it("says so without saying where it is, takes nothing out, and leads back to a page that is read again", async () => {
    fileMap(M, null);
    await ask("ada", "map");
    expect([alerts(), buttons()]).toEqual([[GONE], [["Close", false]]]);
    await click("Close");
    expect([question(), moved, focused()]).toEqual([null, [[M, null]], "Page"]);
  });

  it("says the same of a thing that is still in the project, but not to be seen any more", async () => {
    await ask("pat", "map");
    // Ada's account is being deleted, so her work is gone for everybody.
    metadataDb().prepare("UPDATE accounts SET status = 'deleting' WHERE id = 'ada'").run();
    await act(async () => root.render(<SignedIn account={null}><Page /></SignedIn>));
    await act(async () => press({ kind: "map", id: M, name: "Crossings", owner: null }, [SURVEY]));
    await settle();
    expect([alerts(), buttons(), placed("map")]).toEqual([[GONE], [["Close", false]], ["Survey"]]);
  });

  it("does not say that nothing changed where the answer to the first press was lost", async () => {
    await ask("ada", "map");
    const answer = globalThis.fetch;
    let lost = false;
    vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
      const response = await answer(input, init);
      if (init?.method !== "PATCH" || lost) return response;
      lost = true;
      throw new TypeError("Failed to fetch");
    });
    await click("Take it out");
    expect(placed("map")).toEqual([null]);
    expect([alerts(), buttons()]).toEqual([[GONE], [["Close", false]]]);
  });

  it("keeps the question where the map was changed after it was asked, and takes it out on the next press", async () => {
    await ask("ada", "map");
    metadataDb().prepare("UPDATE maps SET edit_revision = 'ffffffffffffffffffffffffffffffff' WHERE id = ?").run(M);
    await click("Take it out");
    expect(alerts()).toEqual(["The map was changed a moment ago. Try again."]);
    await click("Take it out");
    expect([placed("map"), says()]).toEqual([[null], ["Crossings taken out of Survey."]]);
  });
});

it("tells two projects of one name apart, in the choice, in the question and afterwards", async () => {
  shareProject("ada", "Mine", [], [D]);
  metadataDb().prepare("UPDATE projects SET name = 'Survey' WHERE id = 'Mine'").run();
  const projects = [{ id: "Survey", name: "Survey", role: "editor" as const, owner: { name: "Pat Olsen", sqlName: "pat" } }, { id: "Mine", name: "Survey", role: "owner" as const }];
  await ask("ada", "dataset", takeOutPlaces({ projectIds: ["Survey", "Mine"] }, null, projects));
  expect(question()![0]).toBe("Take roads out of a project?");
  expect(all("option").map(text)).toEqual(["Survey (Only you)", "Survey (Pat Olsen’s project)"]);
  await click("Take it out");
  expect([placed("dataset"), says()]).toEqual([["Survey"], ["roads taken out of Survey (Only you)."]]);
  await click("Undo");
  expect([placed("dataset").sort(), says()]).toEqual([["Mine", "Survey"], ["roads is back in Survey (Only you)."]]);
  // In one of them alone, the question says which.
  await ask("ada", "map", takeOutPlaces({ projectIds: ["Survey"] }, null, projects));
  expect(question()![0]).toBe("Take Crossings out of Survey (Pat Olsen’s project)?");
});

it("goes on without a name for a project one is not in", async () => {
  metadataDb().prepare("DELETE FROM project_people WHERE account_id = 'ada'").run();
  await ask("ada", "map", [{ id: "Survey", name: null }]);
  expect(question()).toEqual(["Take Crossings out of a project you’re not in?",
    `${ENDS} Nothing is deleted: the map stays yours, and its datasets stay where they are. You can’t put it back yourself.`]);
  await click("Take it out");
  expect([says(), button("Undo"), placed("map")]).toEqual([["Crossings taken out of a project you’re not in."], undefined, [null]]);
});

it("takes it out of the one project that is picked where there are several, also where neither has a name", async () => {
  fileDataset("Elsewhere", D);
  metadataDb().prepare("DELETE FROM project_people WHERE account_id = 'ada'").run();
  await ask("ada", "dataset", takeOutPlaces({ projectIds: ["Survey", "Elsewhere"] }, null, []));
  expect(question()![0]).toBe("Take roads out of a project?");
  expect(all("option").map(text)).toEqual(["A project you’re not in (1 of 2)", "A project you’re not in (2 of 2)"]);
  await click("Take it out");
  expect([placed("dataset"), moved]).toEqual([["Elsewhere"], [[D, { left: "Survey" }]]]);
  expect(says()).toEqual(["roads taken out of a project you’re not in."]);
});
