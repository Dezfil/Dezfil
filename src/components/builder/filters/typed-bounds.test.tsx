import { act, useEffect, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FieldStats, LayerField } from "@/lib/layer-fields";
import type { LayerFilter } from "@/lib/viz";
import { closePrivateState } from "../../auth/private-state";
import { aLayer } from "../../testing/a-map";
import { mountForm } from "../../testing/field-host";
import { FilterSection } from "../FilterSection";
import { useBoundTexts } from "./use-bound-texts";

/** Two bounds typed into a filter: what contradicts itself or cannot be read
 * is refused in the box it was typed in, and the filter stays as it was. */
const bins = Array.from({ length: 20 }, () => 1);
const RATE = { name: "rate", type: "DOUBLE", numeric: true, kind: "numeric" } as LayerField;
const WHEN = { name: "occurred", type: "TIMESTAMP", numeric: false, kind: "time" } as LayerField;
const DAY = { name: "day", type: "DATE", numeric: false, kind: "time" } as LayerField;
const STATS: Record<string, FieldStats> = {
  rate: { field: "rate", kind: "numeric", numeric: true, min: 3.5, max: 427.6, mean: 60, bins },
  occurred: { field: "occurred", kind: "time", numeric: false, min: "2025-01-01T00:20:00", max: "2025-12-31T19:49:00", bins },
  shift: { field: "shift", kind: "time", numeric: false, min: "2025-08-07T06:00:00", max: "2025-08-07T14:30:00", bins },
  day: { field: "day", kind: "time", numeric: false, min: "2025-01-01T00:00:00", max: "2025-12-31T00:00:00", bins },
  week: { field: "week", kind: "time", numeric: false, min: "2025-05-01T00:00:00", max: "2025-05-06T00:00:00", bins },
};
let page: ReturnType<typeof mountForm>;
let saved: LayerFilter[][];
beforeEach(() => {
  page = mountForm();
  saved = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string) =>
    Response.json(STATS[Object.keys(STATS).find((name) => String(url).includes(`/fields/${name}`))!])));
});
afterEach(() => { page.unmount(); closePrivateState(); vi.unstubAllGlobals(); });

function Section({ field, first }: { field: LayerField; first: LayerFilter }) {
  const [filters, setFilters] = useState([first]);
  return <FilterSection layer={aLayer({ filters })} fields={[field]}
    onFilters={async (next) => { saved.push(next); setFilters(next); return true; }} />;
}
const open = async (field: LayerField, first: LayerFilter) => {
  await page.render(<Section key={field.name} field={field} first={first} />);
  await page.settle();
};
const box = (name: string) => page.one(`input[aria-label="${name}"]`);
const typeInto = async (name: string, value: string) => {
  await page.type(box(name), value);
  await page.leave(box(name), page.main);
  await page.settle();
};

describe("a number range that is typed", () => {
  const range = (min: number | null, max: number | null): LayerFilter => ({ field: "rate", kind: "range", min, max });

  it("refuses a minimum above the highest value there is", async () => {
    await open(RATE, range(null, null));
    await typeInto("rate minimum", "500");
    expect(saved).toEqual([]);
    expect(box("rate minimum").value).toBe("500");
    expect(page.wrong(box("rate minimum"))).toBe("The minimum is above the maximum, 427.6. Type a lower number.");
    expect(page.wrong(box("rate maximum"))).toBeNull();
  });

  it("refuses a maximum below the minimum, and takes the next good one", async () => {
    await open(RATE, range(20, 40));
    await typeInto("rate maximum", "10");
    expect(saved).toEqual([]);
    expect(page.wrong(box("rate maximum"))).toBe("The maximum is below the minimum, 20. Type a higher number.");
    await typeInto("rate maximum", "50");
    expect(saved).toEqual([[range(20, 50)]]);
    expect(page.wrong(box("rate maximum"))).toBeNull();
  });

  it("takes both bounds once the second one fits the first", async () => {
    await open(RATE, range(10, 20));
    await typeInto("rate minimum", "100");
    expect(saved).toEqual([]);
    await typeInto("rate maximum", "200");
    expect(saved).toEqual([[range(100, 200)]]);
    expect([page.wrong(box("rate minimum")), page.wrong(box("rate maximum"))]).toEqual([null, null]);
  });

  it("saves nothing for a box that is only visited", async () => {
    await open(RATE, range(20, 40));
    await page.leave(box("rate minimum"), page.main);
    await page.settle();
    expect(saved).toEqual([]);
  });
});

describe("a time range that is typed", () => {
  const range = (field: string, min: string | null, max: string | null): LayerFilter => ({ field, kind: "timerange", min, max });

  it("shows dates the way the app writes them", async () => {
    await open(WHEN, range("occurred", "2025-03-01T08:30:00", null));
    expect(box("occurred start").value).toBe("1 Mar 2025, 08:30");
    expect(box("occurred end").getAttribute("placeholder")).toBe("31 Dec 2025");
    await open(DAY, range("day", null, null));
    expect(box("day end").getAttribute("placeholder")).toBe("31 Dec 2025");
  });

  it("hints at the days of the data, which fit the boxes, and says the times on hover", async () => {
    const hint = (name: string) => [box(name).getAttribute("placeholder"), box(name).getAttribute("title")];
    await open(WHEN, range("occurred", null, null));
    expect([hint("occurred start"), hint("occurred end")]).toEqual([["1 Jan 2025", "1 Jan 2025, 00:20"], ["31 Dec 2025", "31 Dec 2025, 19:49"]]);
    await typeInto("occurred start", "2 Mar 2025");
    expect(box("occurred start").getAttribute("title"), "a bound that stands there speaks for itself").toBeNull();
    await open(DAY, range("day", null, null));
    expect(hint("day end")).toEqual(["31 Dec 2025", null]);
  });

  it("hints at the times where the data is of one day", async () => {
    await open({ ...WHEN, name: "shift" }, range("shift", null, null));
    expect([box("shift start"), box("shift end")].map((one) => one.getAttribute("placeholder"))).toEqual(["7 Aug 2025, 06:00", "7 Aug 2025, 14:30"]);
    expect(box("shift end").getAttribute("title")).toBe("7 Aug 2025, 14:30");
  });

  it.each([
    ["15 Jun 2025", "2025-06-15"],
    ["15 june 2025", "2025-06-15"],
    ["15 Jun 2025, 08:30", "2025-06-15T08:30"],
    ["15 Jun 2025 08:30:12", "2025-06-15T08:30:12"],
    ["2025-06-15", "2025-06-15"],
    ["2025-06-15T08:30:00", "2025-06-15T08:30:00"],
    ["15.06.25", "2025-06-15"],
  ])("takes %s", async (typed, stored) => {
    await open(WHEN, range("occurred", null, null));
    await typeInto("occurred start", typed);
    expect(saved).toEqual([[range("occurred", stored, null)]]);
    expect(page.wrong(box("occurred start"))).toBeNull();
  });

  it.each(["last summer", "25-12-31", "32.13.2025", "31 Feb 2025", "2025-02-31", "15 Jun 2025, 25:00"])("refuses %s and keeps the filter", async (typed) => {
    await open(WHEN, range("occurred", "2025-03-01", null));
    await typeInto("occurred start", typed);
    expect(saved).toEqual([]);
    expect(box("occurred start").value).toBe(typed);
    expect(page.wrong(box("occurred start"))).toBe("This date cannot be read. Type it like 15 Jun 2025 or 2025-06-15.");
  });

  it("refuses a start after the end", async () => {
    await open(WHEN, range("occurred", null, "2025-06-01"));
    await typeInto("occurred start", "2 Jul 2025");
    expect(saved).toEqual([]);
    expect(page.wrong(box("occurred start"))).toBe("The start is after the end, 1 Jun 2025, 00:00. Type an earlier date.");
  });

  it("refuses an end before the first date there is", async () => {
    await open(WHEN, range("occurred", null, null));
    await typeInto("occurred end", "31 Dec 2024");
    expect(saved).toEqual([]);
    expect(page.wrong(box("occurred end"))).toBe("The end is before the start, 1 Jan 2025, 00:20. Type a later date.");
  });

  it.each([["7 Aug 2025", "TIMESTAMP"], ["2025-08-07", "TIMESTAMP WITH TIME ZONE"]])("takes the end %s as the whole day, and shows the day", async (typed, type) => {
    await open({ ...WHEN, type }, range("occurred", "2025-08-07", null));
    await typeInto("occurred end", typed);
    expect(saved).toEqual([[range("occurred", "2025-08-07", "2025-08-07T23:59:59.999999")]]);
    expect([page.wrong(box("occurred end")), box("occurred end").value]).toEqual([null, "7 Aug 2025"]);
    // Gone into and left, it is the same end.
    await typeInto("occurred end", "7 Aug 2025");
    expect(saved).toHaveLength(1);
  });

  it("keeps the end of a column of pure days as the day", async () => {
    await open(DAY, range("day", null, null));
    await typeInto("day end", "7 Aug 2025");
    expect(saved).toEqual([[range("day", null, "2025-08-07")]]);
    expect(box("day end").value).toBe("7 Aug 2025");
  });

  it("names days of a column of days, also where a clock time was stored", async () => {
    await open(DAY, range("day", "2025-03-01T02:32:10", "2025-06-30T02:32:10"));
    expect([box("day start").value, box("day end").value]).toEqual(["2 Mar 2025", "30 Jun 2025"]);
    await typeInto("day end", "7 Aug 2025, 10:36");
    expect(saved).toEqual([[range("day", "2025-03-02", "2025-08-07")]]);
    expect(box("day end").value).toBe("7 Aug 2025");
  });

  it("moves the handles of a column of days by days, and leaves one between them", async () => {
    await open({ ...DAY, name: "week" }, range("week", "2025-05-02", "2025-05-03"));
    const press = async (name: string, key: string) => {
      await page.key(box(name), key);
      await act(async () => page.props(box(name)).onKeyUp?.({}));
      await page.settle();
      return saved.at(-1);
    };
    expect(await press("Maximum", "ArrowRight")).toEqual([range("week", "2025-05-02", "2025-05-04")]);
    expect(await press("Minimum", "PageUp")).toEqual([range("week", "2025-05-03", "2025-05-04")]);
    expect(await press("Maximum", "Home")).toEqual([range("week", "2025-05-03", "2025-05-03")]);
    const fill = page.all("div").find((part) => part.className.includes("trackFill"))!;
    expect(parseFloat(String(fill.style.width)), "one day of six").toBeCloseTo(100 / 6);
    expect(await press("Maximum", "End")).toEqual([range("week", "2025-05-03", null)]);
  });

  it("says of an end stored at midnight that it is, and leaves it until the day is typed", async () => {
    await open(WHEN, range("occurred", "2025-03-01", "2025-08-07"));
    expect(box("occurred end").value).toBe("7 Aug 2025, 00:00");
    await typeInto("occurred start", "2 Mar 2025");
    expect(saved).toEqual([[range("occurred", "2025-03-02", "2025-08-07")]]);
    await typeInto("occurred end", "7 Aug 2025");
    expect(saved[1]).toEqual([range("occurred", "2025-03-02", "2025-08-07T23:59:59.999999")]);
  });

  it.each(["2025-08-07T23:59:59.999999", "2025-12-31T23:59:59.999999"])("keeps the end %s while the other handle moves, also past the last date there is", async (end) => {
    await open(WHEN, range("occurred", null, end));
    const low = box("Minimum");
    await page.key(low, "PageUp");
    await act(async () => page.props(low).onKeyUp?.({}));
    await page.settle();
    expect(saved).toEqual([[range("occurred", expect.stringMatching(/^2025-02-06T/) as string, end)]]);
    const fill = page.all("div").find((part) => part.className.includes("trackFill"))!;
    const [from, width] = [fill.style.left, fill.style.width].map((part) => parseFloat(String(part)));
    expect(from + width).toBeLessThanOrEqual(100.0001);
  });

  it("opens a side again when its box is emptied", async () => {
    await open(WHEN, range("occurred", "2025-03-01", null));
    await typeInto("occurred start", "");
    expect(saved).toEqual([[range("occurred", null, null)]]);
  });

  it("leaves the other bound as it is stored", async () => {
    await open(WHEN, range("occurred", "2025-03-01T00:00:00", "2025-06-01T10:00:00.250"));
    expect(box("occurred end").value).toBe("1 Jun 2025, 10:00:00.250");
    await typeInto("occurred start", "2 Mar 2025");
    expect(saved).toEqual([[range("occurred", "2025-03-02", "2025-06-01T10:00:00.250")]]);
  });
});

it("leaves a box as it stands on the page when somebody comes into it, also with another text on its way", async () => {
  // The key that leaves the first box saves it, and the page writes both
  // anew. The second has the focus by then, its text marked to be typed over.
  let boxes!: ReturnType<typeof useBoundTexts>;
  function Boxes() {
    const held = useBoundTexts(["0", "23"]);
    useEffect(() => { boxes = held; });
    return <output>{held.texts.join(" to ")}</output>;
  }
  await page.render(<Boxes />);
  await act(async () => { boxes.show(["12.0", "23.0"]); boxes.enter(1, "23"); });
  expect(page.one("output").textContent).toBe("12.0 to 23");
  await act(async () => { boxes.leave(1); boxes.show(["12.0", "23.0"]); });
  expect(page.one("output").textContent).toBe("12.0 to 23.0");
});

/** The section as the builder has it: a change shows at once and is saved
 * after it, the layer comes anew with the answer, and what somebody else
 * changed or an undo took back comes in between. */
describe.each([
  {
    kind: "number", field: RATE, low: "rate minimum", high: "rate maximum", first: ["3.5", "427.6"],
    of: (min: string | number, max: string | number): LayerFilter => ({ field: "rate", kind: "range", min: Number(min), max: Number(max) }),
    typed: ["12", "18"], shown: ["12", "18"], others: ["5", "90"], shownOthers: ["5", "90"],
    wrong: "500", reason: "The minimum is above the maximum, 427.6. Type a lower number.",
  },
  {
    kind: "time", field: DAY, low: "day start", high: "day end", first: ["2025-01-01", "2025-12-31"],
    of: (min: string | number, max: string | number): LayerFilter => ({ field: "day", kind: "timerange", min: String(min), max: String(max) }),
    typed: ["2025-03-01", "2025-06-30"], shown: ["1 Mar 2025", "30 Jun 2025"], others: ["2025-02-03", "2025-11-05"], shownOthers: ["3 Feb 2025", "5 Nov 2025"],
    wrong: "32.13.2025", reason: "This date cannot be read. Type it like 15 Jun 2025 or 2025-06-15.",
  },
])("two $kind boxes typed one after the other", ({ field, low, high, first, of, typed, shown, others, shownOthers, wrong, reason }) => {
  let answers: ((accepted: boolean) => Promise<void>)[];
  /** The filter as it is now, from anywhere. */
  let comes: (filter: LayerFilter) => Promise<void>;
  function Builder() {
    const [filters, setFilters] = useState([of(first[0], first[1])]);
    useEffect(() => { comes = async (filter) => { await act(async () => setFilters([filter])); }; }, []);
    return <FilterSection layer={aLayer({ filters })} fields={[field]} onFilters={(next) => {
      saved.push(next);
      setFilters(next);
      return new Promise((done) => answers.push(async (accepted) => {
        await act(async () => { if (accepted) setFilters(structuredClone(next)); done(accepted); });
      }));
    }} />;
  }
  const texts = () => [box(low).value, box(high).value];
  const type = (name: string, value: string) => page.type(box(name), value);
  const leave = async (name: string, to: string | null) => { await page.leave(box(name), to ? box(to) : page.main); await page.settle(); };
  beforeEach(async () => {
    answers = [];
    await page.render(<Builder />);
    await page.settle();
  });

  it("keeps the second text while the first is being saved, and saves both", async () => {
    await type(low, typed[0]);
    await leave(low, high);
    await type(high, typed[1].slice(0, 1));
    await answers[0](true);
    expect(texts()).toEqual([shown[0], typed[1].slice(0, 1)]);
    await type(high, typed[1]);
    await leave(high, null);
    expect(saved.at(-1)).toEqual([of(typed[0], typed[1])]);
    await answers[1](true);
    expect(texts()).toEqual(shown);
  });

  it("saves both where the first answer comes after the second save", async () => {
    await type(low, typed[0]);
    await leave(low, high);
    await type(high, typed[1]);
    await leave(high, null);
    expect(saved).toHaveLength(2);
    expect(saved[1]).toEqual([of(typed[0], typed[1])]);
    // The answer to the first is applied under what is still on its way.
    await comes(of(typed[0], typed[1]));
    await answers[1](true);
    expect(texts()).toEqual(shown);
  });

  it("keeps the typed text through a change from elsewhere, and saves it beside that change", async () => {
    await type(high, typed[1]);
    await comes(of(others[0], others[1]));
    expect(texts()).toEqual([shownOthers[0], typed[1]]);
    await leave(high, null);
    expect(saved).toEqual([[of(others[0], typed[1])]]);
    expect(texts()).toEqual([shownOthers[0], shown[1]]);
  });

  it("leaves a box alone that somebody is in, and gives it the stored text once it is left", async () => {
    await act(async () => box(high).focus());
    const before = box(high).value;
    await comes(of(others[0], others[1]));
    expect(texts()).toEqual([shownOthers[0], before]);
    await leave(high, null);
    expect(texts()).toEqual(shownOthers);
    expect(saved, "a box that was only visited put its old text back").toEqual([]);
  });

  it("keeps the second text where the first save is refused, and taken back", async () => {
    await type(low, typed[0]);
    await leave(low, high);
    await type(high, typed[1]);
    await answers[0](false);
    expect(texts()).toEqual([shown[0], typed[1]]);
    const back = of(first[0], first[1]);
    await comes(back);
    expect(texts()[1]).toBe(typed[1]);
    await leave(high, null);
    expect(saved.at(-1)).toEqual([of(first[0], typed[1])]);
  });

  it("gives on Escape the bound that is stored by now, and is nobody's box again", async () => {
    await page.typeIn(box(high), typed[1]);
    await comes(of(others[0], others[1]));
    expect(await page.pressKey("Escape")).toBe(true);
    expect(texts()).toEqual(shownOthers);
    expect(await page.pressKey("Escape"), "nothing is typed any more").toBe(false);
    await leave(high, null);
    await comes(of(typed[0], typed[1]));
    expect(texts()).toEqual(shown);
    expect(saved).toEqual([]);
  });

  it("takes a refused text back on Escape, with its reason", async () => {
    const before = texts();
    await page.typeIn(box(low), wrong);
    await leave(low, high);
    expect(page.wrong(box(low))).toBe(reason);
    await act(async () => box(low).focus());
    expect(await page.pressKey("Escape")).toBe(true);
    expect([texts(), page.wrong(box(low))]).toEqual([before, null]);
    await leave(low, null);
    expect(saved).toEqual([]);
  });

  it("keeps a text that was refused with its reason, whatever comes from elsewhere", async () => {
    await type(low, wrong);
    await leave(low, high);
    expect(page.wrong(box(low))).toBe(reason);
    await comes(of(first[0], first[1]));
    expect([box(low).value, page.wrong(box(low))]).toEqual([wrong, reason]);
    // The other box, only visited, neither saves nor takes the blame.
    await leave(high, null);
    expect([page.wrong(box(low)), page.wrong(box(high))]).toEqual([reason, null]);
    expect(saved).toEqual([]);
  });
});
