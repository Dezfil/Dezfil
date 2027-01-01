import { describe, expect, it } from "vitest";
import { markOf, refreshedWords, refreshOutcome, refreshWords, runningWords, type ConnectionNow, type ReadAgain, type RefreshAnswer, type RefreshOutcome } from "./refresh-outcome";

const before = { id: "t1", file: "tables/old.parquet", at: "2026-12-28T21:11:00Z" };
const same: ReadAgain = { kind: "table", mark: before };
const newer: ReadAgain = { kind: "table", mark: { ...before, file: "tables/new.parquet", at: "2026-12-29T08:00:00Z" } };
/** Its geometry was set meanwhile: other data, no later import. */
const altered: ReadAgain = { kind: "table", mark: { ...before, file: "tables/new.parquet" } };
const another: ReadAgain = { kind: "table", mark: { id: "t2", file: "tables/new.parquet", at: "2026-12-29T08:00:00Z" } };
const gone: ReadAgain = { kind: "gone" };
const unread: ReadAgain = { kind: "unread" };
const refused = (code: string): RefreshAnswer => ({ kind: "refused", code, message: "The server's words." });
const lost: RefreshAnswer = { kind: "lost" };
const link = (state: ConnectionNow["state"]): ConnectionNow => ({ id: "c1", name: "City geodata", state });

describe("what a refresh came to, by the table read again", () => {
  it.each<[string, RefreshAnswer, ReadAgain, ConnectionNow | null, RefreshOutcome["kind"]]>([
    ["answered", { kind: "done" }, unread, null, "refreshed"],
    ["refused, the table as it was", refused("fetch_failed"), same, null, "unchanged"],
    ["refused, and another refresh has replaced it", refused("fetch_failed"), newer, null, "changed"],
    ["refused, and its geometry was set", refused("input_changed"), altered, null, "changed"],
    ["refused, and another table has its name", refused("not_found"), another, null, "changed"],
    ["refused, and it is gone", refused("not_found"), gone, null, "gone"],
    ["refused, and it could not be read again", refused("fetch_failed"), unread, null, "refused"],
    ["another refresh runs", refused("refresh_in_flight"), same, null, "busy"],
    ["another refresh ran and is done", refused("refresh_in_flight"), newer, null, "changed"],
    ["a table of the same import is gone", refused("not_found"), same, null, "member_deleted"],
    ["the database did not answer", refused("connection_failed"), same, link("failing"), "connection_failed"],
    ["the database's address is not allowed", refused("egress_blocked"), same, link("unread"), "connection_failed"],
    ["the connection was deleted", refused("not_found"), same, link("deleted"), "connection_deleted"],
    ["the connection was deleted, the list not read", refused("not_found"), same, link("unread"), "connection_deleted"],
    ["the database answers, its table is gone", refused("not_refreshable"), same, link("works"), "unchanged"],
    ["no answer, the table as it was", lost, same, null, "unknown"],
    ["no answer, and the new data is there", lost, newer, null, "refreshed"],
    ["no answer, and its geometry was set", lost, altered, null, "changed"],
    ["no answer, and another table has its name", lost, another, null, "changed"],
    ["no answer, and it is gone", lost, gone, null, "gone"],
    ["no answer to anything", lost, unread, null, "unknown"],
    ["no answer, from a database that fails", lost, same, link("failing"), "unknown"],
  ])("%s", (_, answer, now, connection, kind) => {
    expect(refreshOutcome({ before, answer, now, connection }).kind).toBe(kind);
  });
});

it("says openly what is wrong with the file, and keeps the words of an engine behind the detail", () => {
  const outcome = (code: string) => refreshOutcome({ before, answer: { kind: "refused", code, message: "Why." }, now: same, connection: null });
  for (const code of ["malformed_file", "remote_fetch_failed", "remote_timeout", "remote_too_large"]) expect(outcome(code)).toEqual({ kind: "unchanged", why: "Why." });
  expect(outcome("sql_error")).toEqual({ kind: "unchanged", detail: "Why." });
});

describe("what is said of it", () => {
  const words = (outcome: RefreshOutcome, together = false) => {
    const said = refreshWords(outcome, { together, dataFrom: "28 Dec 2026, 23:11" })!;
    return [said.sentence.replaceAll("{name}", "berlin_districts"), said.detail, said.action];
  };
  const kept = "berlin_districts was not refreshed. Your data from 28 Dec 2026, 23:11 is still here, unchanged.";
  const detail = "The server's words.";
  it.each<[RefreshOutcome, string, string | null, string | null]>([
    [{ kind: "unchanged", detail }, kept, detail, "again"],
    [{ kind: "unchanged", why: "There is a web page at the link." }, `${kept} There is a web page at the link.`, null, "again"],
    [{ kind: "connection_failed", detail, connection: { id: "c1", name: "City geodata" } }, `${kept} Its connection “City geodata” failed.`, detail, "connection"],
    [{ kind: "connection_deleted" }, `${kept} The connection it came from was deleted.`, null, null],
    [{ kind: "member_deleted" }, `${kept} A table that was imported with it was deleted, so they can’t be refreshed together.`, null, null],
    [{ kind: "refused", detail }, "berlin_districts was not refreshed.", detail, "reload"],
    [{ kind: "busy" }, "berlin_districts is being changed by another refresh.", null, "reload"],
    [{ kind: "changed" }, "berlin_districts was changed while this ran.", null, "reload"],
    [{ kind: "gone" }, "berlin_districts was deleted.", null, "back"],
    [{ kind: "unknown" }, "The answer got lost, so it is not known whether berlin_districts was refreshed.", null, "reload"],
  ])("$kind", (outcome, sentence, more, action) => {
    expect(words(outcome)).toEqual([sentence, more, action]);
  });

  it("names the tables imported with it wherever it speaks of what was refreshed", () => {
    expect(words({ kind: "unchanged", detail }, true)[0]).toBe("berlin_districts and the tables imported with it were not refreshed. Your data from 28 Dec 2026, 23:11 is still here, unchanged.");
    expect(words({ kind: "unknown" }, true)[0]).toBe("The answer got lost, so it is not known whether berlin_districts and the tables imported with it were refreshed.");
    expect(runningWords(false)).toEqual({ lead: "Refreshing {name}.", rest: "You can keep using it. It changes when all the new data is here." });
    expect(runningWords(true).lead).toBe("Refreshing {name} and the tables imported with it.");
    expect(refreshedWords(true)).toBe("{name} and the tables imported with it were refreshed.");
  });

  it("says nothing of a success, which the page shows by the new data", () => {
    expect(refreshWords({ kind: "refreshed" }, { together: false, dataFrom: "" })).toBeNull();
  });
});

it("dates a table's data by its last import, or by its making", () => {
  const table = { id: "t1", file: "f", createdAt: "2026-01-01T00:00:00Z", importedAt: null };
  expect(markOf(table).at).toBe("2026-01-01T00:00:00Z");
  expect(markOf({ ...table, importedAt: "2026-02-01T00:00:00Z" }).at).toBe("2026-02-01T00:00:00Z");
});
