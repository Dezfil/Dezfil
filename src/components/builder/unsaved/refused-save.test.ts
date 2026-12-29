import { expect, it } from "vitest";
import { mapPart, refusedAct, refusedSave } from "./refused-save";

const answer = (status: number, message: string) => Response.json({ error: { code: "x", message } }, { status });

it("gives the server's reason where it has one, and says what went back", async () => {
  expect(await refusedSave(answer(400, "legendTitle is too long."), "Collisions is"))
    .toEqual({ title: "Couldn’t save your last change", text: "legendTitle is too long. Collisions is back as it was before." });
  expect((await refusedSave(answer(500, "boom"), "Collisions is")).text).toBe("The server had a problem, so Collisions is back as it was before.");
  expect((await refusedSave(answer(500, "boom"), "the widgets are")).text).toBe("The server had a problem, so the widgets are back as they were before.");
  // A name is nobody's sentence: it stays as it was written.
  expect((await refusedSave(answer(400, "No."), "berlin_crashes is")).text).toBe("No. berlin_crashes is back as it was before.");
  // A reason without its stop, as the query engine gives them.
  expect((await refusedSave(answer(400, "Unknown column a"), "the basemap is")).text).toBe("Unknown column a. The basemap is back as it was before.");
});

it("names the part of the map a write changes", () => {
  expect([mapPart({ name: "a" }), mapPart({ basemap: null, customBasemap: null }), mapPart({ widgets: [], timeline: null }), mapPart({ viewport: {} })])
    .toEqual(["the map’s name is", "the basemap is", "your change is", "your change is"]);
});

it("says nothing went back for an act that changed nothing", async () => {
  expect(await refusedAct(answer(403, "Only Lena can delete this map."), "Couldn’t delete Collisions")).toEqual({ title: "Couldn’t delete Collisions", text: "Only Lena can delete this map." });
  expect((await refusedAct(answer(500, "boom"), "t")).text).toBe("The server had a problem. Try again.");
});
