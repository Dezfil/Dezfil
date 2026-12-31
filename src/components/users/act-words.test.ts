import { expect, it } from "vitest";
import { changeWords, invitedWords, newLinkWords, pictureWords, stillSo, undoOf, type AccessChange } from "./act-words";

const mara = { name: "Mara Klein", lastSignInAt: "2026-12-28T10:00:00Z" }, aylin = { name: "Aylin Demir", lastSignInAt: null };

const standing: Parameters<typeof stillSo>[0] = { status: "active", isAdmin: false, lastSignInAt: "2026-12-28T10:00:00Z" };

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

it.each<[AccessChange, Partial<typeof standing>, boolean]>([
  [{ status: "deactivated" }, { status: "deactivated" }, true], [{ status: "deactivated" }, { status: "active" }, false],
  [{ status: "active" }, { status: "active" }, true], [{ status: "active" }, { status: "deactivated" }, false],
  [{ isAdmin: true }, { isAdmin: true }, true], [{ isAdmin: true }, { isAdmin: false }, false],
  [{ isAdmin: false }, { isAdmin: false, status: "deactivated" }, true], [{ isAdmin: false }, { isAdmin: true }, false],
])("%o holds of a person who stands as %o: %s", (change, now, holds) => {
  expect(stillSo({ ...standing, ...now }, standing, change)).toBe(holds);
});

it("does not say of somebody who signed in that they have not", () => {
  const invited = { status: "invited", isAdmin: false, lastSignInAt: null } as const, signedIn = { ...invited, status: "active", lastSignInAt: "2026-12-30T08:00:00Z" } as const;
  expect(stillSo(invited, invited, { status: "active" })).toBe(true); expect(stillSo(signedIn, invited, { status: "active" })).toBe(false);
  expect(stillSo({ ...signedIn, isAdmin: true }, invited, { isAdmin: true })).toBe(true);
});

it("points at the link only where there is one", () => {
  expect(invitedWords(aylin, true)).toBe("Aylin Demir is invited. Give them the sign-in link.");
  expect(invitedWords(aylin, false)).toBe("Aylin Demir is invited.");
  expect(pictureWords(mara)).toBe("Mara Klein’s picture is removed.");
});

it("warns only of what a new link ends: the password and all that hangs on it, or the link given before", () => {
  expect(newLinkWords(mara)).toMatch(/^The current password, earlier links and browser sessions stop working, and any AI key of theirs is removed\./);
  expect(newLinkWords(aylin)).toBe("The link you gave them before stops working.");
});
