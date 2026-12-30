import { expect, it } from "vitest";
import { linksThatEnd, speaksOfInvitation, whatGoes, whoLosesAccess } from "./delete-window-words";
import type { DeletionPreview } from "./deletion-client";

const nothing: DeletionPreview["totals"] = { maps: 0, datasets: 0, workflows: 0, projects: 0, connections: 0, publishedLinks: 0 };
const answer = (invited: boolean, totals = nothing): DeletionPreview => ({
  account: { id: "ilse", name: "Ilse Brandt", email: "ilse@example.test" }, invited, totals, people: 0, you: false, confirmation: "" });

it.each([
  [0, false, null],
  [1, true, "You lose access to shared work."],
  [2, true, "You and 1 other person lose access to shared work."],
  [4, true, "You and 3 other people lose access to shared work."],
  [1, false, "1 other person loses access to shared work."],
  [3, false, "3 other people lose access to shared work."],
])("says who loses access, of %s people with the reader among them: %s", (people, you, sentence) => {
  const said = whoLosesAccess({ people, you });
  expect(said && said.who + said.rest).toBe(sentence);
});

it("speaks of published links only when there are some", () => {
  expect([0, 1, 2].map(publishedLinks => linksThatEnd({ publishedLinks }))).toEqual([null, "1 published link stops working.", "2 published links stop working."]);
});

it.each([
  ["an account with work", answer(false, { ...nothing, maps: 1 }), "Everything the account owns is deleted with it. This cannot be undone.", "Everything the account owns is deleted with it. This cannot be undone."],
  ["an account without any", answer(false), "The account owns nothing, so only the account itself goes. This cannot be undone.", "The account owns nothing, so only the account itself goes. This cannot be undone."],
  ["an invitation", answer(true), "Their sign-in link stops working. Nothing else is lost.", "They can no longer sign in with this invitation. Nothing else is lost."],
  ["an invited owner of older work", answer(true, { ...nothing, datasets: 2 }), "Everything the account owns is deleted with it. This cannot be undone.", "Everything the account owns is deleted with it. This cannot be undone."],
])("says what goes with %s, without and with a sign-in service", (_who, preview, own, service) => {
  expect(whatGoes(preview, false)).toBe(own);
  expect(whatGoes(preview, true)).toBe(service);
});

it("calls it an invitation as the list does until the server has said that nothing else goes", () => {
  expect([speaksOfInvitation(true, null), speaksOfInvitation(false, null)]).toEqual([true, false]);
  expect(speaksOfInvitation(true, answer(true))).toBe(true);
  // They signed in since the list was read, or own what the instance took over.
  expect(speaksOfInvitation(true, answer(false))).toBe(false);
  expect(speaksOfInvitation(true, answer(true, { ...nothing, projects: 1 }))).toBe(false);
});
