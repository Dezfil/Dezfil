import { expect, it } from "vitest";
import { changeWords, invitedWords, pictureWords, undoOf, type AccessChange } from "./act-words";

const mara = { name: "Mara Klein", lastSignInAt: "2026-12-28T10:00:00Z" }, aylin = { name: "Aylin Demir", lastSignInAt: null };

it.each<[AccessChange, string, string, AccessChange | null]>([
  [{ status: "deactivated" }, "Mara Klein is deactivated. Their work stays, read-only.", "Aylin Demir is deactivated.", { status: "active" }],
  [{ status: "active" }, "Mara Klein is active again.", "Aylin Demir’s invitation is open again. They have not signed in yet.", null],
  [{ isAdmin: true }, "Mara Klein is now an admin.", "Aylin Demir is now an admin.", { isAdmin: false }],
  [{ isAdmin: false }, "Mara Klein is no longer an admin.", "Aylin Demir is no longer an admin.", { isAdmin: true }],
])("says %o of an account and of an invitation, and knows the way back", (change, account, invitation, back) => {
  expect(changeWords(mara, change)).toBe(account);
  expect(changeWords(aylin, change)).toBe(invitation);
  expect(undoOf(change)).toEqual(back);
});

it("points at the link only where there is one", () => {
  expect(invitedWords(aylin, true)).toBe("Aylin Demir is invited. Give them the link below.");
  expect(invitedWords(aylin, false)).toBe("Aylin Demir is invited.");
  expect(pictureWords(mara)).toBe("Mara Klein’s picture is removed.");
});
