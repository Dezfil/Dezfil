import { expect, it } from "vitest";
import { doneLine, neverBeganNote, rowWords, runningLine, stuckNote, type Leaving } from "./deletion-words";

const sven: Leaving = { name: "Sven Ostrowski", invited: false }, ilse: Leaving = { name: "Ilse Brandt", invited: false };
const aylin: Leaving = { name: "Aylin Demir", invited: true }, tomas: Leaving = { name: "Tomas Reuter", invited: true };

it.each<[string, Leaving[], string | null, string | null]>([
  ["none", [], null, null],
  ["one account", [sven], "Sven Ostrowski’s account is being deleted. You can leave this page.", "Sven Ostrowski’s account is deleted."],
  ["one invitation", [aylin], "Aylin Demir’s invitation is being deleted. You can leave this page.", "Aylin Demir’s invitation is deleted."],
  ["two accounts", [sven, ilse], "2 accounts are being deleted. You can leave this page.", "2 accounts are deleted."],
  ["two invitations", [aylin, tomas], "2 invitations are being deleted. You can leave this page.", "2 invitations are deleted."],
  ["both kinds", [sven, aylin, tomas], "3 deletions are running. You can leave this page.", "3 deletions are done."],
])("says what runs and what is over for %s", (_which, those, runs, over) => {
  expect(runningLine(those)).toBe(runs);
  expect(doneLine(those)).toBe(over);
});

it("names the one that got stuck and the one that never began, an invitation as one", () => {
  expect(stuckNote(sven)).toBe("Sven Ostrowski’s account could not be deleted completely. It stays closed: nobody can sign in to it or open its work.");
  expect(stuckNote(aylin)).toBe("Aylin Demir’s invitation could not be deleted completely. It stays closed: nobody can sign in to it or open its work.");
  expect(neverBeganNote(sven)).toBe("Sven Ostrowski’s account was not deleted. Try again.");
  expect(neverBeganNote(aylin)).toBe("Aylin Demir’s invitation was not deleted. Try again.");
});

it.each([
  ["pending", 0, "Deleting"],
  ["pending", 1, "Deleting · waiting for 1 running job"],
  ["pending", 2, "Deleting · waiting for 2 running jobs"],
  ["needs-retry", 2, "Deletion unfinished"],
] as const)("words a row that is %s with %s jobs before it", (state, waiting, words) => {
  expect(rowWords(state, waiting)).toBe(words);
});
