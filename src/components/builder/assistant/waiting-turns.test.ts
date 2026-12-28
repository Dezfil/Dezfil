import { describe, expect, it } from "vitest";
import { dotStands, nextRead, waitingOn, type Listed, type PaneFacts, type RememberedTurn } from "./waiting-turns";

const action = (id: string, mapId: string | null, runId = `run-${id}`): Listed => ({ id, runId, mapId });
const remembered = (id: string, mapId: string, runId = `run-${id}`): RememberedTurn => ({ runId, actionId: id, mapId, message: `About ${id}` });
const facts = (over: Partial<PaneFacts>): PaneFacts => ({ here: "A", shown: null, waiting: [], remembered: [], writing: false, ...over });

describe("which actions wait on a map", () => {
  it("are those asked there, whatever they change, the oldest first", () => {
    const list = [action("b", "B"), action("a1", "A"), action("none", null), action("a2", "A")];
    expect(waitingOn("A", list).map((a) => a.id)).toEqual(["a1", "a2"]);
  });
  it("are none on a page that is no map, not even those that name none", () => {
    expect(waitingOn(null, [action("a", "A"), action("none", null)])).toEqual([]);
  });
});

describe("what the pane reads next", () => {
  it("takes up the oldest that waits here, one at a time, until none is left", () => {
    const waiting = [action("old", "A"), action("other", "B"), action("new", "A")];
    expect(nextRead(facts({ waiting }))).toEqual({ runId: "run-old", because: "waiting" });
    expect(nextRead(facts({ waiting: waiting.slice(1) }))).toEqual({ runId: "run-new", because: "waiting" });
    expect(nextRead(facts({ waiting: [waiting[1]] }))).toBeNull();
  });
  it("is nothing on a page that is no map, and nothing about another map's", () => {
    expect(nextRead(facts({ here: null, waiting: [action("a", "A")], remembered: [remembered("x", "A")] }))).toBeNull();
    expect(nextRead(facts({ here: "B", waiting: [action("a", "A")], remembered: [remembered("x", "A")] }))).toBeNull();
  });
  it("never exchanges a card that stands, not even for an older one", () => {
    expect(nextRead(facts({ shown: { id: "new", runId: "run-new" }, waiting: [action("old", "A"), action("new", "A")] }))).toBeNull();
  });
  it("reads a shown card's request once its question is listed no longer", () => {
    expect(nextRead(facts({ shown: { id: "x", runId: "run-x" }, waiting: [action("y", "A")] }))).toEqual({ runId: "run-x", because: "gone" });
  });
  it("tells two questions of one request apart", () => {
    const second = action("second", "A", "run");
    expect(nextRead(facts({ shown: { id: "first", runId: "run" }, waiting: [second] }))).toEqual({ runId: "run", because: "gone" });
    expect(nextRead(facts({ remembered: [remembered("first", "A", "run")], waiting: [second] }))).toEqual({ runId: "run", because: "gone" });
  });
  it("settles what this tab knew of before it takes up what waits", () => {
    const waiting = [action("old", "A")];
    expect(nextRead(facts({ waiting, remembered: [remembered("ended", "A")] }))).toEqual({ runId: "run-ended", because: "gone" });
    expect(nextRead(facts({ waiting, remembered: [remembered("old", "A")] }))).toEqual({ runId: "run-old", because: "waiting" });
  });
  it("reads a request that still runs again and takes up nothing over it", () => {
    const waiting = [action("old", "A")];
    expect(nextRead(facts({ running: "run-x", waiting, remembered: [remembered("ended", "A"), remembered("x", "A")] }))).toEqual({ runId: "run-x", because: "gone" });
    // One this tab only sent, and that never waited, is the person's to read.
    expect(nextRead(facts({ running: "run-sent", waiting, remembered: [remembered("ended", "A")] }))).toBeNull();
  });
  it("leaves the message box to somebody who is writing, but still says what became of a turn it knew", () => {
    expect(nextRead(facts({ waiting: [action("a", "A")], writing: true }))).toBeNull();
    expect(nextRead(facts({ remembered: [remembered("ended", "A")], writing: true }))).toEqual({ runId: "run-ended", because: "gone" });
  });
});

describe("the dot", () => {
  it("stands while an action waits on this map, and only there", () => {
    expect(dotStands("A", [action("a", "A")])).toBe(true);
    expect(dotStands("B", [action("a", "A"), action("none", null)])).toBe(false);
    expect(dotStands(null, [action("none", null)])).toBe(false);
  });
});
