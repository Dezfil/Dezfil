import { describe, expect, it } from "vitest";
import { asksFirst, lossLines, placeIn, type MapStanding } from "./map-deletion";
import type { ScopeProject } from "./scope/model";
import type { PeopleRead } from "./sharing/use-project-people";

/**
 * Who loses a map that is deleted, and whether that is asked first: every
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
const standing = (projectId: string | null, people: PeopleRead = read(), over: { published?: boolean; unread?: true } = {}): MapStanding => ({
  map: { id: "m", name: "Cyclist collisions 2025", projectId, editRevision: "r1", published: over.published ?? false },
  place: placeIn(projectId, PROJECTS, () => people),
  ...(over.unread ? { unread: true as const } : {}),
});

describe("deleting a map", () => {
  it.each([
    ["in no project", standing(null), false, []],
    ["in a project of one's own that nobody else is in", standing("own", read()), false, []],
    ["whose others are deactivated", standing("own", read(person("Jonas Weber", { deactivated: true }))), false, []],
    ["with one other person", standing("own", read(JONAS)), true, ["Jonas loses it too."]],
    ["with two, one of three deactivated", standing("own", read(JONAS, MARA, person("Ilse Brandt", { deactivated: true }))), true, ["Jonas and Mara lose it too."]],
    ["with three", standing("own", read(JONAS, MARA, ILSE)), true, ["Ilse, Jonas and Mara lose it too."]],
    ["with four", standing("own", read(JONAS, MARA, ILSE, BO)), true, ["Bo, Ilse and 2 more people lose it too."]],
    ["whose people are still loading", standing("own", { status: "loading" }), true, ["Everyone in Berlin cycling safety loses it too."]],
    ["whose people cannot be read", standing("own", { status: "failed" }), true, ["Everyone in Berlin cycling safety loses it too."]],
    ["in somebody else's project", standing("theirs"), true, ["Everyone in Kiezblocks loses it too."]],
    ["in a project one is not in", standing("gone"), true, ["The people of a project you’re not in lose it too."]],
  ] as const)("a draft %s", (_where, at, asks, lines) => {
    expect(asksFirst(at)).toBe(asks);
    expect(lossLines(at)).toEqual(lines);
    // Published, it always asks, and its link comes after its people.
    const published = { ...at, map: { ...at.map, published: true } };
    expect(asksFirst(published)).toBe(true);
    expect(lossLines(published)).toEqual([...lines, "Its link and every embed stop working."]);
  });

  it("asks where the map could not be read again, whatever the list held", () => {
    expect(asksFirst(standing(null, read(), { unread: true }))).toBe(true);
    expect(asksFirst(standing("own", read(), { unread: true }))).toBe(true);
  });
});
