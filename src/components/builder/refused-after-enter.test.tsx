import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LayerField } from "@/lib/layer-fields";
import { paintLegend } from "@/lib/style/legend";
import type { QuantileFill, SizeScale } from "@/lib/style/style";
import type { LayerFilter } from "@/lib/viz";
import { closePrivateState } from "../auth/private-state";
import { aLayer } from "../testing/a-map";
import { HostElement, HostEvent } from "../testing/dom-host";
import { mountForm } from "../testing/field-host";
import { FilterSection } from "./FilterSection";
import { ClassRows } from "./style-panel/ClassRows";
import { SizeControl } from "./style-panel/SizeControl";

/** Enter leaves a field that saves as it is left. Where what was typed is
 * refused the person is still at it: the cursor stays, so that Escape takes the
 * text back and Enter tries again. Taken, the field is left. */
let page: ReturnType<typeof mountForm>;
let saves: number;
beforeEach(() => {
  page = mountForm();
  saves = 0;
  const blur = HostElement.prototype.blur;
  vi.spyOn(HostElement.prototype, "blur").mockImplementation(function (this: HostElement) {
    blur.call(this);
    this.dispatchEvent(new HostEvent("focusout", { bubbles: true }));
  });
  vi.stubGlobal("fetch", vi.fn(async (url: string) => Response.json(String(url).includes("/fields/rate")
    ? { field: "rate", kind: "numeric", numeric: true, min: 3, max: 400, mean: 60, bins: [1, 2] }
    : { field: "seen", kind: "time", numeric: false, min: "2025-01-01T00:20:00", max: "2025-12-31T19:49:00", bins: [1, 2] })));
});
afterEach(() => { page.unmount(); closePrivateState(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function Sizes() {
  const [scale, setScale] = useState<SizeScale>({ attribute: "v", domain: [0, 100], range: [4, 28] });
  const save = (next: SizeScale) => { saves += 1; setScale(next); };
  return <SizeControl label="Radius" field={["style.pointRadius", "style.pointRadiusBy"]} fixed={5} fixedMin={1} fixedMax={40} fixedStep={1} rangeCap={60}
    scale={scale} fields={[]} disabled={false} defaultRange={[2, 20]} resolveScale={async () => null} onFixed={() => {}} onScale={save}
    onScalePreview={() => {}} onScaleCommit={async (next) => { save(next); return true; }} />;
}
function Classes() {
  const [paint, setPaint] = useState<QuantileFill>({ type: "quantile", attribute: "v", palette: "p", method: "quantile", breaks: [10, 20],
    colors: [0, 1, 2].map((i) => ({ r: 40 * i, g: 10, b: 10, a: 1 })) });
  return <ClassRows paint={paint} legend={paintLegend(paint)!} channel="Fill" custom={false} disabled={false}
    onPaint={(next) => { saves += 1; setPaint(next as QuantileFill); }} />;
}
function Filter({ field, first }: { field: LayerField; first: LayerFilter }) {
  const [filters, setFilters] = useState([first]);
  return <FilterSection layer={aLayer({ filters })} fields={[field]} onFilters={async (next) => { saves += 1; setFilters(next); return true; }} />;
}
const RATE = { name: "rate", type: "DOUBLE", numeric: true, kind: "numeric" } as LayerField;
const SEEN = { name: "seen", type: "TIMESTAMP", numeric: false, kind: "time" } as LayerField;

describe.each([
  ["a largest size", <Sizes key="s" />, "Radius maximum", "28", "2", "30"],
  ["a class boundary", <Classes key="c" />, "Fill class boundary 1", "10", "25", "12"],
  ["a bound of a number filter", <Filter key="n" field={RATE} first={{ field: "rate", kind: "range", min: 20, max: 40 }} />, "rate maximum", "40", "10", "50"],
  ["a bound of a date filter", <Filter key="d" field={SEEN} first={{ field: "seen", kind: "timerange", min: "2025-03-01", max: "2025-06-01T10:00:00" }} />,
    "seen end", "1 Jun 2025, 10:00", "last summer", "2 Jul 2025"],
])("%s", (_, form, name, stored, wrong, good) => {
  const box = () => page.one(`input[aria-label="${name}"]`);
  const inIt = () => page.document.activeElement === box();
  const enter = async (text: string) => { await page.typeIn(box(), text); await page.pressKey("Enter"); await page.settle(); };
  beforeEach(async () => { await page.render(form); await page.settle(); });

  it("keeps the cursor when it is refused after Enter, and Escape takes it back", async () => {
    await enter(wrong);
    expect([box().value, page.wrong(box()) !== null, inIt()]).toEqual([wrong, true, true]);
    await page.pressKey("Enter");
    expect([page.wrong(box()) !== null, inIt()], "Enter once more is refused once more").toEqual([true, true]);
    expect(await page.pressKey("Escape")).toBe(true);
    expect([box().value, page.wrong(box()), saves]).toEqual([stored, null, 0]);
  });

  it("lets the cursor go when it is taken", async () => {
    await enter(good);
    expect([saves, inIt()]).toEqual([1, false]);
  });
});
