import { act, useEffect, useState } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SizeScale } from "@/lib/style/style";
import { mountForm } from "../../testing/field-host";
import { SizeControl } from "./SizeControl";

/** The smallest and largest size a field drives. The map draws a size with
 * each letter, and it is saved once the box is left. Neither end may pass the
 * other or the limits of a size, what is typed on one side never moves the
 * other side, and a number that does not fit leaves the range as it was before
 * it was typed. */
let page: ReturnType<typeof mountForm>;
let drawn: [number, number][], taken: [number, number][];
let first: [number, number];
beforeEach(() => { page = mountForm(); drawn = []; taken = []; first = [2, 20]; });
afterEach(() => page.unmount());

function Size({ draws = true }: { draws?: boolean }) {
  const [scale, setScale] = useState<SizeScale>({ attribute: "v", domain: [0, 100], range: first });
  const save = (next: SizeScale) => { taken.push(next.range); setScale(next); };
  return <SizeControl label="Radius" field={["style.pointRadius", "style.pointRadiusBy"]} fixed={5} fixedMin={1} fixedMax={40} fixedStep={1} rangeCap={60} scale={scale} fields={[]}
    disabled={false} defaultRange={[2, 20]} resolveScale={async () => null} onFixed={() => {}} onScale={save}
    onScalePreview={draws ? (next) => { drawn.push(next.range); } : undefined} onScaleCommit={draws ? async (next) => { save(next); return true; } : undefined} />;
}
const box = (name: string) => page.one(`input[aria-label="${name}"]`);
const leave = (name: string) => page.leave(box(name), page.main);

it("refuses a smallest size above the largest one", async () => {
  await page.render(<Size />);
  await page.type(box("Radius minimum"), "30");
  expect(page.wrong(box("Radius minimum"))).toBeNull();
  await leave("Radius minimum");
  expect([drawn, taken]).toEqual([[], []]);
  expect([box("Radius minimum").value, box("Radius maximum").value]).toEqual(["30", "20"]);
  expect(page.wrong(box("Radius minimum"))).toBe("The minimum is above the maximum, 20 px. Type a smaller size.");
  await page.type(box("Radius minimum"), "3");
  expect([drawn, taken]).toEqual([[[3, 20]], []]);
  expect(page.wrong(box("Radius minimum"))).toBeNull();
  await leave("Radius minimum");
  expect(taken).toEqual([[3, 20]]);
});

it("refuses a largest size below the smallest one", async () => {
  await page.render(<Size />);
  await page.type(box("Radius maximum"), "1");
  await leave("Radius maximum");
  expect([drawn, taken]).toEqual([[], []]);
  expect(page.wrong(box("Radius maximum"))).toBe("The maximum is below the minimum, 2 px. Type a larger size.");
});

describe("a refused size", () => {
  const values = () => [box("Radius minimum").value, box("Radius maximum").value];
  const reasons = () => [page.wrong(box("Radius minimum")), page.wrong(box("Radius maximum"))];
  const typed = async (name: string, text: string) => { await page.type(box(name), text); await leave(name); };

  it("is saved with the other one that makes room for it", async () => {
    await page.render(<Size />);
    await typed("Radius minimum", "33");
    await page.type(box("Radius maximum"), "3");
    expect([values(), drawn]).toEqual([["33", "3"], [[2, 3]]]);
    expect(reasons()).toEqual(["The minimum is above the maximum, 3 px. Type a smaller size.", null]);
    await page.type(box("Radius maximum"), "38");
    expect([drawn.at(-1), reasons()]).toEqual([[33, 38], [null, null]]);
    await leave("Radius maximum");
    expect([taken, values(), reasons()]).toEqual([[[33, 38]], ["33", "38"], [null, null]]);
  });

  it("goes the other way round as well", async () => {
    first = [12, 20];
    await page.render(<Size />);
    await typed("Radius maximum", "8");
    await typed("Radius minimum", "4");
    expect([taken, values(), reasons()]).toEqual([[[4, 8]], ["4", "8"], [null, null]]);
  });

  it("stays with its reason where the other one makes no room, which is saved alone", async () => {
    await page.render(<Size />);
    await typed("Radius minimum", "33");
    await typed("Radius maximum", "30");
    expect([taken, values()]).toEqual([[[2, 30]], ["33", "30"]]);
    expect(reasons()).toEqual(["The minimum is above the maximum, 30 px. Type a smaller size.", null]);
    await typed("Radius maximum", "61");
    expect([taken.length, values()]).toEqual([1, ["33", "61"]]);
    expect(reasons()).toEqual(["The minimum is above the maximum, 30 px. Type a smaller size.", "A size cannot be above 60 px. Type a smaller size."]);
  });

  it("is offered, and not saved, once somebody else's change makes room for it", async () => {
    let comes!: (range: [number, number]) => void;
    function Shared() {
      const [range, setRange] = useState<[number, number]>([2, 20]);
      useEffect(() => { comes = setRange; }, []);
      const save = async (next: SizeScale) => { taken.push(next.range); setRange(next.range); return true; };
      return <SizeControl label="Radius" field={["style.pointRadius", "style.pointRadiusBy"]} fixed={5} fixedMin={1} fixedMax={40} fixedStep={1} rangeCap={60}
        scale={{ attribute: "v", domain: [0, 100], range }} fields={[]} disabled={false} defaultRange={[2, 20]} resolveScale={async () => null}
        onFixed={() => {}} onScale={(next) => { void save(next); }} onScalePreview={() => {}} onScaleCommit={save} />;
    }
    await page.render(<Shared />);
    await typed("Radius minimum", "33");
    await act(async () => comes([2, 40]));
    expect([values(), reasons()[0]]).toEqual([["33", "40"], "33 px fits now. Press Enter in the box to use it."]);
    await leave("Radius maximum");
    expect(taken).toEqual([]);
    await leave("Radius minimum");
    expect([taken, reasons()]).toEqual([[[33, 40]], [null, null]]);
    // The size it was typed over is another: the text goes with it.
    await typed("Radius minimum", "50");
    await act(async () => comes([5, 40]));
    expect([values(), reasons()]).toEqual([["5", "40"], [null, null]]);
  });

  it("goes with the other one on Escape, in either box", async () => {
    await page.render(<Size />);
    await typed("Radius minimum", "33");
    await page.typeIn(box("Radius maximum"), "38");
    expect(await page.pressKey("Escape")).toBe(true);
    await leave("Radius maximum");
    expect([taken, values(), reasons()]).toEqual([[], ["2", "20"], [null, null]]);
  });
});

it("takes an emptied box for nothing typed yet", async () => {
  await page.render(<Size />);
  await page.type(box("Radius maximum"), "2");
  await page.type(box("Radius maximum"), "");
  expect([drawn, box("Radius maximum").value, page.wrong(box("Radius maximum"))]).toEqual([[[2, 2], [2, 20]], "", null]);
  await leave("Radius maximum");
  expect([taken, box("Radius maximum").value]).toEqual([[], "20"]);
});

it.each<[string, [number, number], string, string]>([
  ["Radius maximum", [0, 20], "-1", "A size cannot be below 0 px. Type a larger size."],
  ["Radius minimum", [2, 20], "-1", "A size cannot be below 0 px. Type a larger size."],
  ["Radius minimum", [2, 60], "99", "A size cannot be above 60 px. Type a smaller size."],
  ["Radius maximum", [2, 20], "61", "A size cannot be above 60 px. Type a smaller size."],
])("refuses in %s of %j a number that no size has, and takes none in its place", async (name, range, text, reason) => {
  first = range;
  await page.render(<Size />);
  await page.type(box(name), text);
  await leave(name);
  expect([drawn, taken]).toEqual([[], []]);
  expect([box(name).value, page.wrong(box(name))]).toEqual([text, reason]);
});

it("draws the range from before again where the number on the way to a refused one fitted, and saves neither", async () => {
  await page.render(<Size />);
  await page.type(box("Radius minimum"), "3");
  await page.type(box("Radius minimum"), "30");
  await leave("Radius minimum");
  expect([drawn, taken]).toEqual([[[3, 20], [2, 20]], []]);
  expect([box("Radius minimum").value, page.wrong(box("Radius minimum"))]).toEqual(["30", "The minimum is above the maximum, 20 px. Type a smaller size."]);
  await page.type(box("Radius minimum"), "13");
  await leave("Radius minimum");
  expect([drawn.at(-1), taken]).toEqual([[13, 20], [[13, 20]]]);
});

describe("Escape", () => {
  it("takes a refused number back with its reason, also once the box was left and entered again", async () => {
    await page.render(<Size />);
    await page.typeIn(box("Radius minimum"), "30");
    await leave("Radius minimum");
    box("Radius minimum").focus();
    expect(await page.pressKey("Escape")).toBe(true);
    expect([box("Radius minimum").value, page.wrong(box("Radius minimum"))]).toEqual(["2", null]);
    expect(await page.pressKey("Escape"), "nothing is typed any more").toBe(false);
    await leave("Radius minimum");
    expect([drawn, taken]).toEqual([[], []]);
  });

  it("takes an emptied box back", async () => {
    await page.render(<Size />);
    await page.typeIn(box("Radius maximum"), "");
    expect(await page.pressKey("Escape")).toBe(true);
    expect(box("Radius maximum").value).toBe("20");
  });
});

it("is saved as the box is left where no map draws it meanwhile", async () => {
  await page.render(<Size draws={false} />);
  await page.type(box("Radius minimum"), "3");
  await page.type(box("Radius minimum"), "13");
  expect(taken).toEqual([]);
  await leave("Radius minimum");
  expect(taken).toEqual([[13, 20]]);
});
