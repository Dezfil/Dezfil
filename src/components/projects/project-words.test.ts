import { describe, expect, it } from "vitest";
import type { PersonLabel } from "../sharing/people";
import { filledBy, readOnlyWords } from "./project-words";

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
