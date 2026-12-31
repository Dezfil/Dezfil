import { describe, expect, it } from "vitest";
import type { ProjectPersonWire } from "../sharing/people";
import { accessLine, leavingLine, missingLayerLine, movesOutLine, othersMayBeIn, placeWords, type Phrase, type Place } from "./access-model";

/**
 * Who sees what is put into a project, as Lena reads it. She owns Berlin
 * (with Jonas and Mara), Kiez (with Mara and Sam), Tram (nobody) and Depot
 * (with Kim alone, whose account is deactivated); the people of Lost and of
 * Gone could not be read, those of Slow are on their way. Atlas is Ilse's
 * and Harbor is Jonas's: of these she knows their owners and nobody else.
 */

const person = (sqlName: string, name: string, over: Partial<ProjectPersonWire> = {}): ProjectPersonWire =>
  ({ sqlName, name, role: "viewer", deactivated: false, ...over });
const lena = person("lena", "Lena Vogel", { role: "owner" });
const jonas = person("jonas", "Jonas Weber", { role: "editor" });
const mara = person("mara", "Mara Klein");
const sam = person("sam", "Sam Ito");
const ilse = person("ilse", "Ilse Brandt");
const nora = person("nora", "Nora Adler");
const kim = person("kim", "Kim Falk", { deactivated: true });
const own = (name: string, ...people: ProjectPersonWire[]): Place => ({ kind: "own", id: name, name, people: { status: "ready", people: [lena, ...people] } });
const unread = (name: string, status: "loading" | "failed"): Place => ({ kind: "own", id: name, name, people: { status } });
const theirs = (name: string, owner: ProjectPersonWire, id = name): Place => ({ kind: "theirs", id, name, owner: { name: owner.name, sqlName: owner.sqlName } });

const berlin = own("Berlin", jonas, mara);
const kiez = own("Kiez", sam, mara);
const tram = own("Tram");
const depot = own("Depot", kim);
const lost = unread("Lost", "failed");
const gone = unread("Gone", "failed");
const slow = unread("Slow", "loading");
const atlas = theirs("Atlas", ilse);
const harbor = theirs("Harbor", jonas);
const left: Place = { kind: "not-in", id: "left" }, leftToo: Place = { kind: "not-in", id: "left too" };
const fresh: Place = { kind: "new" };

const text = (phrases: Phrase[]) => phrases.map((p) => p.text).join("");
const names = (phrases: Phrase[]) => phrases.filter((p) => p.strong).map((p) => p.text);
const only = (name: string) => `People who are only in ${name} will no longer see the map.`;
const NOT_IN = "a project you’re not in";

describe("moving a map from any project to any other", () => {
  const FROM: Record<string, Place[]> = {
    "no project": [], Tram: [tram], Berlin: [berlin], Depot: [depot], Lost: [lost], Slow: [slow], Atlas: [atlas], left: [left],
  };
  const both = "Mara Klein and Sam Ito will see the map.";
  const all = (name: string) => `Everyone in ${name} will see the map.`;
  const TO: [string, Place, Record<string, string>][] = [
    ["one's own that nobody shares", own("Quay"), {
      "no project": "", Tram: "", Depot: "", Slow: only("Slow"),
      Berlin: "Jonas Weber and Mara Klein will no longer see the map.",
      Lost: only("Lost"), Atlas: only("Atlas"), left: only(NOT_IN),
    }],
    ["one's own with people", kiez, {
      "no project": both, Tram: both, Depot: both, Slow: `${both} ${only("Slow")}`,
      Berlin: "Sam Ito will see the map. Jonas Weber will no longer see the map.",
      Lost: `${both} ${only("Lost")}`, Atlas: `${both} ${only("Atlas")}`, left: `${both} ${only(NOT_IN)}`,
    }],
    ["one's own whose people could not be read", gone, {
      "no project": all("Gone"), Tram: all("Gone"), Depot: all("Gone"), Slow: `${all("Gone")} ${only("Slow")}`,
      Berlin: `${all("Gone")} ${only("Berlin")}`,
      Lost: `${all("Gone")} ${only("Lost")}`, Atlas: `${all("Gone")} ${only("Atlas")}`, left: `${all("Gone")} ${only(NOT_IN)}`,
    }],
    ["one's own whose people are on their way", unread("Soon", "loading"), {
      "no project": all("Soon"), Tram: all("Soon"), Depot: all("Soon"), Slow: `${all("Soon")} ${only("Slow")}`,
      Berlin: `${all("Soon")} ${only("Berlin")}`,
      Lost: `${all("Soon")} ${only("Lost")}`, Atlas: `${all("Soon")} ${only("Atlas")}`, left: `${all("Soon")} ${only(NOT_IN)}`,
    }],
    ["somebody else's", harbor, {
      "no project": all("Harbor"), Tram: all("Harbor"), Depot: all("Harbor"), Slow: `${all("Harbor")} ${only("Slow")}`,
      Berlin: `${all("Harbor")} ${only("Berlin")}`,
      Lost: `${all("Harbor")} ${only("Lost")}`, Atlas: `${all("Harbor")} ${only("Atlas")}`, left: `${all("Harbor")} ${only(NOT_IN)}`,
    }],
    ["a new one", fresh, {
      "no project": "", Tram: "", Depot: "", Slow: only("Slow"),
      Berlin: "Jonas Weber and Mara Klein will no longer see the map.",
      Lost: only("Lost"), Atlas: only("Atlas"), left: only(NOT_IN),
    }],
  ];
  it.each(TO.flatMap(([into, to, lines]) => Object.keys(FROM).map((from) => [from, into, to, lines[from]] as const)))(
    "from %s into %s", (from, _into, to, line) => {
      expect(text(accessLine({ noun: "map", from: FROM[from], to }))).toBe(line);
    },
  );

  it("says nothing while no project is picked", () => {
    expect(accessLine({ noun: "map", from: [berlin], to: null })).toEqual([]);
  });

  it("does not say that the owner of the picked project loses what they will see", () => {
    expect(text(accessLine({ noun: "map", from: [own("Survey", jonas)], to: harbor }))).toBe("Everyone in Harbor will see the map.");
  });

  it("does not say that the owner of the former project gains what they see already", () => {
    expect(text(accessLine({ noun: "map", from: [atlas], to: own("Survey", ilse, mara) }))).toBe(
      "Mara Klein will see the map. People who are only in Atlas will no longer see the map.",
    );
  });

  it("names nobody of somebody else's project but its owner, and never how many", () => {
    const line = accessLine({ noun: "map", from: [atlas], to: harbor });
    expect(names(line)).toEqual(["Everyone in Harbor", "Atlas"]);
    expect(text(line)).not.toMatch(/\d|Brandt|Weber/);
  });

  it("tells two projects of one name apart, so a move between them still says who loses it", () => {
    const [one, other] = [theirs("Survey", ilse, "s1"), theirs("Survey", ilse, "s2")];
    expect(text(accessLine({ noun: "map", from: [one], to: other }))).toBe(`Everyone in Survey will see the map. ${only("Survey")}`);
    expect(text(accessLine({ noun: "map", from: [one], to: one }))).toBe("Everyone in Survey will see the map.");
    expect(text(accessLine({ noun: "map", from: [], to: other, workflows: [[one], [other]] }))).toBe(
      "Everyone in Survey will see the map and the workflows you tick. People who are only in Survey will no longer see the workflow that leaves it.",
    );
  });

  it("sets the names apart, and from four on names two and counts the rest", () => {
    expect(names(accessLine({ noun: "map", from: [], to: own("P", jonas, mara, sam) }))).toEqual(["Jonas Weber, Mara Klein and Sam Ito"]);
    const four = accessLine({ noun: "map", from: [], to: own("P", jonas, mara, sam, nora, kim) });
    expect(names(four)).toEqual(["Jonas Weber, Mara Klein and 2 more people"]);
    expect(text(four)).toBe("Jonas Weber, Mara Klein and 2 more people will see the map.");
    expect(text(accessLine({ noun: "map", from: [own("P", jonas, mara, sam, nora, ilse)], to: fresh }))).toBe(
      "Ilse Brandt, Jonas Weber and 3 more people will no longer see the map.",
    );
  });
});

describe("what goes along", () => {
  const see = (input: Partial<Parameters<typeof accessLine>[0]>) => text(accessLine({ noun: "map", from: [], to: kiez, ...input }));

  it("is named by kind, as far as any is ticked", () => {
    expect(see({ data: [[], []] })).toBe("Mara Klein and Sam Ito will see the map and the data you tick.");
    expect(see({ workflows: [[]] })).toBe("Mara Klein and Sam Ito will see the map and the workflows you tick.");
    expect(see({ data: [[]], workflows: [[]] })).toBe("Mara Klein and Sam Ito will see the map and the data and workflows you tick.");
    expect(see({ noun: "workflow", data: [[]] })).toBe("Mara Klein and Sam Ito will see the workflow and the data you tick.");
    expect(see({ to: harbor, data: [[]] })).toBe("Everyone in Harbor will see the map and the data you tick.");
  });

  it("is a gain of its own for whoever sees the map already", () => {
    // Mara sees the map in both; the dataset is in no project yet.
    const both = { from: [own("Survey", mara)], to: own("Quay", mara) };
    expect(see(both)).toBe("");
    expect(see({ ...both, data: [[]] })).toBe("Mara Klein will see the data you tick.");
    expect(see({ ...both, workflows: [[tram]] })).toBe("Mara Klein will see the workflows you tick.");
    expect(see({ ...both, data: [[berlin]] })).toBe("");
  });

  it("is lost where a ticked workflow leaves another project, together with the map where both leave one", () => {
    const quay = own("Quay");
    expect(see({ from: [tram], to: quay, workflows: [[berlin]] })).toBe("Jonas Weber and Mara Klein will no longer see the workflow that leaves Berlin.");
    expect(see({ from: [berlin], to: quay, workflows: [[berlin]] })).toBe("Jonas Weber and Mara Klein will no longer see the map and the workflow that leaves Berlin.");
    expect(see({ from: [atlas], to: quay, workflows: [[atlas]] })).toBe("People who are only in Atlas will no longer see the map and the workflow that leaves it.");
    expect(see({ from: [atlas], to: quay, workflows: [[left], [left]] })).toBe(`People who are only in Atlas will no longer see the map. People who are only in ${NOT_IN} will no longer see the workflows that leave it.`);
    // Two the reader is not in have no names to tell them apart by: one sentence.
    expect(see({ from: [left], to: quay, workflows: [[left], [leftToo]] })).toBe("People who are only in 2 projects you’re not in will no longer see the map and the workflows that leave them.");
  });

  it("is not lost where a ticked workflow is in the picked project, in none, or in one nobody else is in", () => {
    expect(see({ workflows: [[kiez], [], [tram]] })).toBe("Mara Klein and Sam Ito will see the map and the workflows you tick.");
  });
});

describe("a dataset, which is added and never moved", () => {
  it("is gained by whoever does not see it in another project, and lost by nobody", () => {
    const add = (from: Place[], to: Place) => text(accessLine({ noun: "dataset", from, to }));
    expect(add([], kiez)).toBe("Mara Klein and Sam Ito will see the dataset.");
    expect(add([berlin], kiez)).toBe("Sam Ito will see the dataset.");
    expect(add([berlin, own("Quay", sam)], kiez)).toBe("");
    expect(add([berlin], harbor)).toBe("Everyone in Harbor will see the dataset.");
    expect(add([berlin, atlas, left], fresh)).toBe("");
    expect(add([berlin], tram)).toBe("");
  });
});

describe("who is in a project, in the picker", () => {
  it.each<[string, Place, string]>([
    ["one's own, shared", berlin, "Shared with Jonas and Mara"],
    ["from four on", own("P", jonas, mara, sam, nora, kim), "Shared with Jonas, Mara and 2 more"],
    ["nobody else in it", tram, "Only you"],
    ["nobody but a deactivated person", depot, "Only you"],
    ["a new one", fresh, "Only you"],
    ["somebody else's", atlas, "Ilse Brandt’s project"],
    ["people on their way", slow, ""],
    ["people that could not be read", lost, ""],
  ])("%s", (_case, place, words) => {
    expect(placeWords(place)).toBe(words);
  });

  it("knows where somebody else is, or may be", () => {
    expect([berlin, atlas, lost, slow].map(othersMayBeIn)).toEqual([true, true, true, true]);
    expect([tram, depot, fresh].map(othersMayBeIn)).toEqual([false, false, false]);
  });
});

describe("a layer that will be missing", () => {
  const stays = { goesAlong: false, isThere: false };
  const LINE = "In Harbor, only people who can already open this dataset will see its layer.";

  it("is said where the dataset neither goes along nor is there already", () => {
    expect(missingLayerLine(harbor, stays)).toBe(LINE);
    expect(missingLayerLine(harbor, { ...stays, goesAlong: true })).toBeNull();
    expect(missingLayerLine(harbor, { ...stays, isThere: true })).toBeNull();
  });

  it("is not said while no project is picked, nor where nobody else is", () => {
    expect(missingLayerLine(null, stays)).toBeNull();
    expect([tram, depot, fresh].map((to) => missingLayerLine(to, stays))).toEqual([null, null, null]);
    expect(missingLayerLine(berlin, stays)).toContain("In Berlin, only people");
    expect(missingLayerLine(lost, stays)).toContain("In Lost, only people");
    expect(missingLayerLine(slow, stays)).toContain("In Slow, only people");
  });
});

describe("a ticked workflow in another project", () => {
  it("says what it leaves, once a project is picked", () => {
    const here = { id: "berlin", place: berlin };
    expect(movesOutLine(here, { id: "kiez" })).toBe("moves out of Berlin");
    expect(movesOutLine(here, { id: null })).toBe("moves out of Berlin");
    expect(movesOutLine({ id: "gone", place: left }, { id: "kiez" })).toBe("moves out of a project you’re not in");
    expect(movesOutLine(here, { id: "berlin" })).toBeNull();
    expect(movesOutLine(here, null)).toBeNull();
    expect(movesOutLine(null, { id: "kiez" })).toBeNull();
  });
});

describe("what leaves other projects for the one it is added to", () => {
  const leaving = (from: Place[], to: Place) => text(leavingLine(from, to));

  it("names whom the reader knows to lose it, and else the projects they are only in", () => {
    expect(leaving([berlin], kiez)).toBe("Jonas Weber will no longer see what moves out of Berlin.");
    expect(leaving([berlin, own("Quay", nora)], kiez)).toBe("Jonas Weber and Nora Adler will no longer see what moves out of Berlin and Quay.");
    expect(leaving([atlas], kiez)).toBe("People who are only in Atlas will no longer see what moves out of it.");
    expect(leaving([left, berlin, atlas], kiez)).toBe(`People who are only in Berlin, Atlas or ${NOT_IN} will no longer see what moves out of them.`);
    expect(leaving([left, leftToo], kiez)).toBe("People who are only in 2 projects you’re not in will no longer see what moves out of them.");
    expect(leaving([berlin], harbor)).toBe("People who are only in Berlin will no longer see what moves out of it.");
  });

  it("says nothing where nothing leaves, or nobody loses it", () => {
    expect([leaving([], kiez), leaving([tram, depot], kiez), leaving([own("Survey", mara)], kiez)]).toEqual(["", "", ""]);
  });
});
