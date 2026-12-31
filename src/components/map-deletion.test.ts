import { describe, expect, it } from "vitest";
import { lossLines, placeIn, type MapStanding } from "./map-deletion";
import type { ScopeProject } from "./scope/model";
import type { PeopleRead } from "./sharing/use-project-people";

/**
 * Who loses a map that is deleted: every
 * place a map can be in, as a draft and published. Each sentence is written
 * out here.
 */

const person = (name: string, over: { role?: "owner" | "editor" | "viewer"; deactivated?: boolean } = {}) =>
  ({ id: name, name, sqlName: name.toLowerCase().replace(" ", "_"), role: "viewer", deactivated: false, ...over }) as never;
const OWNER = person("Lena Vogt", { role: "owner" });
const JONAS = person("Jonas Weber", { role: "editor" }), MARA = person("Mara Lindt"), ILSE = person("Ilse Brandt"), BO = person("Bo Okafor");
const read = (...people: never[]): PeopleRead => ({ status: "ready", people: [OWNER, ...people] });

const PROJECTS: ScopeProject[] = [
  { id: "own", name: "Berlin cycling safety", role: "owner" },
  { id: "theirs", name: "Kiezblocks", role: "editor", owner: { name: "Ilse Brandt", sqlName: "ilse" } },
];
const standing = (projectId: string | null, people: PeopleRead = read(), over: { published?: boolean } = {}): MapStanding => ({
  map: { id: "m", name: "Cyclist collisions 2025", projectId, editRevision: "r1", published: over.published ?? false },
  place: placeIn(projectId, PROJECTS, () => people),
});

describe("deleting a map", () => {
  it.each([
    ["in no project", standing(null), []],
    ["in a project of one's own that nobody else is in", standing("own", read()), []],
    ["whose others are deactivated", standing("own", read(person("Jonas Weber", { deactivated: true }))), []],
    ["with one other person", standing("own", read(JONAS)), ["Jonas loses it too."]],
    ["with two, one of three deactivated", standing("own", read(JONAS, MARA, person("Ilse Brandt", { deactivated: true }))), ["Jonas and Mara lose it too."]],
    ["with three", standing("own", read(JONAS, MARA, ILSE)), ["Ilse, Jonas and Mara lose it too."]],
    ["with four", standing("own", read(JONAS, MARA, ILSE, BO)), ["Bo, Ilse and 2 more people lose it too."]],
    ["whose people are still loading", standing("own", { status: "loading" }), ["Everyone in Berlin cycling safety loses it too."]],
    ["whose people cannot be read", standing("own", { status: "failed" }), ["Everyone in Berlin cycling safety loses it too."]],
    ["in somebody else's project", standing("theirs"), ["Everyone in Kiezblocks loses it too."]],
    ["in a project one is not in", standing("gone"), ["The people of a project you’re not in lose it too."]],
  ] as const)("a draft %s", (_where, at, lines) => {
    expect(lossLines(at)).toEqual(lines);
    // Published, its link comes after its people.
    const published = { ...at, map: { ...at.map, published: true } };
    expect(lossLines(published)).toEqual([...lines, "Its link and every embed stop working."]);
  });
});
