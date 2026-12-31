import { useState } from "react";
import { afterEach, beforeEach, expect, it } from "vitest";
import type { SizeScale } from "@/lib/style/style";
import { mountForm } from "../../testing/field-host";
import { SizeControl } from "./SizeControl";

/** The smallest and largest size a field drives: neither may pass the other,
 * and what is typed on one side never moves the other side. */
let page: ReturnType<typeof mountForm>;
let taken: [number, number][];
beforeEach(() => { page = mountForm(); taken = []; });
afterEach(() => page.unmount());

function Size() {
  const [scale, setScale] = useState<SizeScale>({ attribute: "v", domain: [0, 100], range: [2, 20] });
  return <SizeControl label="Radius" fixed={5} fixedMin={1} fixedMax={40} fixedStep={1} rangeCap={60} scale={scale} fields={[]}
    disabled={false} defaultRange={[2, 20]} resolveScale={async () => null} onFixed={() => {}}
    onScale={(next) => { taken.push(next.range); setScale(next); }} />;
}
const box = (name: string) => page.one(`input[aria-label="${name}"]`);

it("refuses a smallest size above the largest one", async () => {
  await page.render(<Size />);
  await page.type(box("Radius minimum"), "30");
  expect(page.wrong(box("Radius minimum"))).toBeNull();
  await page.leave(box("Radius minimum"), page.main);
  expect(taken).toEqual([]);
  expect(box("Radius minimum").value).toBe("30");
  expect(page.wrong(box("Radius minimum"))).toBe("The minimum is above the maximum, 20 px. Type a smaller size.");
  await page.type(box("Radius minimum"), "3");
  expect(taken).toEqual([[3, 20]]);
  expect(page.wrong(box("Radius minimum"))).toBeNull();
});

it("refuses a largest size below the smallest one", async () => {
  await page.render(<Size />);
  await page.type(box("Radius maximum"), "1");
  await page.leave(box("Radius maximum"), page.main);
  expect(taken).toEqual([]);
  expect(page.wrong(box("Radius maximum"))).toBe("The maximum is below the minimum, 2 px. Type a larger size.");
});

it("takes an emptied box for nothing typed yet", async () => {
  await page.render(<Size />);
  await page.type(box("Radius maximum"), "");
  expect([taken, box("Radius maximum").value, page.wrong(box("Radius maximum"))]).toEqual([[], "", null]);
  await page.leave(box("Radius maximum"), page.main);
  expect(box("Radius maximum").value).toBe("20");
});
