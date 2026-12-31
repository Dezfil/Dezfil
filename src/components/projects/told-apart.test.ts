import { expect, it } from "vitest";
import type { PeopleRead } from "../sharing/use-project-people";
import { toldApart } from "./told-apart";

/** Two of a person's projects can have one name. Each is told by who is in
 * it, and where that says the same of both, by a number. */

const lena = { name: "Lena Vogt", sqlName: "lena" };
const person = (name: string, role = "viewer") => ({ name, sqlName: name.toLowerCase(), role, deactivated: false });
const ready = (...names: string[]) => ({ status: "ready", people: [person("Me", "owner"), ...names.map((name) => person(name))] }) as unknown as PeopleRead;
const own = (id: string, name = "Tram") => ({ id, name, role: "owner" as const });
const theirs = (id: string, name = "Tram") => ({ id, name, role: "editor" as const, owner: lena });
const said = (projects: Parameters<typeof toldApart>[0], people: Record<string, PeopleRead>) => Object.fromEntries(toldApart(projects, new Map(Object.entries(people))));

it("says nothing beside a name that stands alone", () => {
  expect(said([own("a"), own("b", "Port"), theirs("c", "tram lines")], { a: ready(), b: ready() })).toEqual({});
});

it("says who is in each", () => {
  expect(said([own("a"), own("b"), theirs("c")], { a: ready("Jonas", "Mara"), b: ready() }))
    .toEqual({ a: "Shared with Jonas and Mara", b: "Only you", c: "Lena Vogt’s project" });
});

it("counts where that says the same, the same way whatever order they come in", () => {
  const numbered = { a: "1 of 2", b: "2 of 2" };
  expect(said([own("a"), own("b")], { a: ready(), b: ready() })).toEqual(numbered);
  expect(said([theirs("b"), theirs("a")], {})).toEqual(numbered);
  expect(said([own("a"), own("b")], { a: { status: "failed" }, b: ready("Jonas") })).toEqual(numbered);
});

it("waits with it while the people are being read", () => {
  expect(said([own("a"), own("b")], { a: ready() })).toEqual({});
  expect(said([own("a"), own("b")], { a: ready(), b: { status: "loading" } })).toEqual({});
});
