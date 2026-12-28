import { expect, it } from "vitest";
import { readApiError, readApiFailure } from "./api";

/** What a person reads when an answer carries none of the app's words: a
 * proxy in front of the app wrote it. */
const plain = (status: number) => new Response("<html><h1>Nope</h1></html>", { status, headers: { "content-type": "text/html" } });

it.each([
  [429, "The server is busy. Try again in a moment."],
  [503, "The server is busy. Try again in a moment."],
  [502, "The server did not answer."],
  [504, "The server did not answer."],
  [500, "Request failed (500)"],
])("explains a bare %i", async (status, words) => {
  expect(await readApiError(plain(status))).toBe(words);
  expect(await readApiFailure(plain(status))).toEqual({ code: "internal", message: words, unread: true });
});

it("keeps the app's own words, whatever the status", async () => {
  const own = () => Response.json({ error: { code: "query_queue_full", message: "Too many queries are waiting." } }, { status: 503 });
  expect(await readApiError(own())).toBe("Too many queries are waiting.");
  expect(await readApiFailure(own())).toEqual({ code: "query_queue_full", message: "Too many queries are waiting." });
});
