import { expect, it } from "vitest";
import type { RemovalPreview } from "@/lib/project-removal";
import { afterChange, placeOptions, takeOutLabel, takeOutLines, takeOutPlaces, type TakeOutSubject } from "./take-out-model";

/** From where a thing can go, and the words of the question: what ends and
 * what stays, in three short sentences at most. */

const ada = { name: "Ada Brink", sqlName: "ada_brink" };
const PROJECTS = [
  { id: "own", name: "Survey", role: "owner" as const },
  { id: "edits", name: "Harbour", role: "editor" as const, owner: ada },
  { id: "views", name: "Port", role: "viewer" as const, owner: ada },
];
const places = (owner: typeof ada | null, projectIds: string[], only?: string) => takeOutPlaces({ owner, projectIds }, "me", PROJECTS, only);

it("offers every project one's own thing is in, one by one, and those one is not in without a name", () => {
  const all = places(null, ["views", "own", "gone", "edits", "left"]);
  expect(all).toEqual([
    { id: "edits", name: "Harbour" }, { id: "views", name: "Port" }, { id: "own", name: "Survey" },
    { id: "gone", name: null }, { id: "left", name: null },
  ]);
  // Nothing of the two is known, so they are only told apart by a number.
  expect(placeOptions(all)).toEqual(["Harbour", "Port", "Survey", "A project you’re not in (1 of 2)", "A project you’re not in (2 of 2)"]);
  expect(placeOptions(places(null, ["own", "gone"]))).toEqual(["Survey", "A project you’re not in"]);
  expect(places(null, [])).toEqual([]);
});

it("brings along the person's other projects of one name, whether the thing is in them or not", () => {
  const twin = { id: "a-twin", name: "Survey", role: "viewer" as const, owner: ada }, projects = [...PROJECTS, twin];
  const both = { namesakes: [twin, PROJECTS[0]] };
  expect(takeOutPlaces({ owner: null, projectIds: ["own"] }, "me", projects)).toEqual([{ id: "own", name: "Survey", ...both }]);
  expect(takeOutPlaces({ owner: null, projectIds: ["own", "a-twin", "edits"] }, "me", projects))
    .toEqual([{ id: "edits", name: "Harbour" }, { id: "a-twin", name: "Survey", ...both }, { id: "own", name: "Survey", ...both }]);
});

it("offers none while it is not known which projects one is in", () => {
  expect(takeOutPlaces({ owner: null, projectIds: ["own"] }, "me", null)).toEqual([]);
});

it("offers only one's own projects for somebody else's thing", () => {
  expect(places(ada, ["views", "own", "gone", "edits"])).toEqual([{ id: "own", name: "Survey" }]);
  expect(places(ada, ["edits", "views"])).toEqual([]);
});

it("keeps to the project a page shows", () => {
  expect(places(null, ["own", "edits"], "edits")).toEqual([{ id: "edits", name: "Harbour" }]);
});

it("calls the action by whether there is one project or several", () => {
  expect([takeOutLabel(places(null, ["own"])), takeOutLabel(places(null, ["own", "edits"])), takeOutLabel(places(null, ["gone", "left"]))]).toEqual(["Take out of the project", "Take out of a project", "Take out of a project"]);
});

const answer = (over: Partial<RemovalPreview> = {}): RemovalPreview =>
  ({ item: { kind: "map", id: "x", name: "Roads", owner: null }, project: { id: "own", name: "Survey" }, readers: [], complete: true, canPutBack: true, ...over });
const subject = (over: Partial<TakeOutSubject> = {}): TakeOutSubject => ({ kind: "map", id: "x", name: "Roads", owner: null, ...over });

it.each([
  ["one's own map", subject(), "Nothing is deleted: the map stays yours, and its datasets stay where they are."],
  ["a published map", subject({ published: true }), "Nothing is deleted: the map stays yours, its datasets stay where they are, and its public link keeps working."],
  ["a workflow", subject({ kind: "workflow" }), "Nothing is deleted: the workflow stays yours, and its results stay where they are."],
  ["a dataset", subject({ kind: "dataset" }), "Nothing is deleted: the dataset stays yours, and stays in any other project it is in."],
  ["somebody else's dataset", subject({ kind: "dataset", owner: ada }), "Nothing is deleted: the dataset stays Ada’s, and stays in any other project it is in."],
])("says what ends and what stays of %s", (_, of, stays) => {
  expect(takeOutLines(of, null)).toEqual(["People who rely on this project may no longer be able to open it.", stays]);
});

it("says where it cannot be put back, once the server has said so", () => {
  expect(takeOutLines(subject(), answer())).toHaveLength(2);
  expect(takeOutLines(subject(), answer({ canPutBack: false }))[2]).toBe("You can’t put it back yourself.");
});

it("changes a page's list at once, and lets go of somebody else's thing with its last project", () => {
  const map = { id: "x", owner: undefined, projectId: "own" as string | null }, roads = { id: "x", owner: ada, projectIds: ["own", "edits"] };
  expect(afterChange([map], "x", { left: "own" }, "me")).toEqual([{ ...map, projectId: null }]);
  expect(afterChange([{ ...map, projectId: null }], "x", { back: "own" }, "me")).toEqual([map]);
  expect(afterChange([{ ...map, owner: ada }], "x", { left: "own" }, "me")).toEqual([]);
  expect(afterChange([roads], "x", { left: "own" }, "me")).toEqual([{ ...roads, projectIds: ["edits"] }]);
  expect(afterChange([map], "y", { left: "own" }, "me")).toEqual([map]);
});
