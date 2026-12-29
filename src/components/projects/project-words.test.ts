import { describe, expect, it } from "vitest";
import type { PersonLabel, ProjectPersonWire } from "../sharing/people";
import { deleteQuestion, filledBy, losesAccess, readOnlyWords } from "./project-words";

const ilse: PersonLabel = { name: "Ilse Brandt", sqlName: "ilse_brandt" };

describe("a project nobody can add to", () => {
  it.each([
    ["editor", ilse, "Ilse Brandt’s account is deactivated, so nobody can change their maps and workflows or add to this project. You can still open the maps and run the workflows."],
    ["viewer", ilse, "Ilse Brandt’s account is deactivated, so nobody can change their maps and workflows or add to this project. You can still open the maps."],
    ["viewer", undefined, "The owner’s account is deactivated, so nobody can change their maps and workflows or add to this project. You can still open the maps."],
  ] as const)("tells the %s what is left to them", (role, owner, text) => {
    expect(readOnlyWords(owner, role)).toEqual({ title: "Read-only for now.", text });
  });

  it("says who fills an empty one", () => {
    expect(filledBy({ name: "Lena Vogel", sqlName: "lena_vogel" })).toBe(
      "Maps, workflows and data show up here when Lena Vogel or an Editor adds them.",
    );
    expect(filledBy(undefined)).toBe("Maps, workflows and data show up here when its owner or an Editor adds them.");
  });
});

describe("deleting a project", () => {
  const person = (name: string, more: Partial<ProjectPersonWire> = {}): ProjectPersonWire => ({
    name, sqlName: name.toLowerCase().replace(" ", "_"), role: "viewer", deactivated: false, ...more,
  });
  const owner = person("Lena Vogel", { role: "owner" });
  const jonas = person("Jonas Weber", { role: "editor" });
  const mara = person("Mara Klein");
  const gone = person("Ilse Brandt", { deactivated: true });

  it.each<[string, ProjectPersonWire[] | undefined, string | null, string, string]>([
    ["nobody else", [owner], null, "Delete? Its maps and data stay", ""],
    ["a deactivated person, who opens nothing already", [owner, gone], null, "Delete? Its maps and data stay", ""],
    ["one", [owner, jonas, gone], "[Jonas Weber] loses access to it.", "Delete? 1 person loses access", " 1 person loses access to it."],
    ["two", [owner, jonas, mara], "[Jonas Weber and Mara Klein] lose access to it.", "Delete? 2 people lose access", " 2 people lose access to it."],
    [
      "four", [owner, jonas, mara, person("Ana Diaz"), person("Sam Ito")],
      "[Ana Diaz, Jonas Weber and 2 more people] lose access to it.", "Delete? 4 people lose access", " 4 people lose access to it.",
    ],
    [
      "people not read", undefined,
      "People it is shared with lose access to it.", "Delete? Others may lose access", " People it is shared with lose access to it.",
    ],
  ])("says who loses access: %s", (_, people, sentence, question, inLabel) => {
    const loses = losesAccess(people);
    expect(loses && `${loses.who ? `[${loses.who}] ` : ""}${loses.rest}`).toBe(sentence);
    expect(deleteQuestion("Tram corridors", people)).toEqual({
      question,
      label: `Really delete Tram corridors?${inLabel} Every map, workflow and dataset in it stays with its owner.`,
    });
  });
});
