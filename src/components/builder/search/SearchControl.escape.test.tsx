import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { HostElement } from "../../testing/dom-host";
import { mountForm } from "../../testing/field-host";
import { SearchControl } from "./SearchControl";

/** The search of a map under Escape: its list closes first, then what was
 * typed goes, and only then the key is for what is around it. */
let page: ReturnType<typeof mountForm>;
beforeEach(async () => {
  Object.assign(HostElement.prototype, { scrollIntoView() {} });
  page = mountForm();
  const slot = page.document.body.appendChild(page.document.createElement("div"));
  slot.setAttribute("id", "header-actions-start");
  vi.stubGlobal("fetch", vi.fn(async (input: string) => Response.json({
    layers: [], coordinates: [],
    values: String(input).includes("q=alex") ? [{ layerId: "stops", layerName: "Stops", field: "name", value: "Alexanderplatz", point: [13.4, 52.5] }] : [],
  })));
  await page.render(<SearchControl mapId="m" map={null} onAction={() => {}} />);
});
afterEach(() => { page.unmount(); vi.unstubAllGlobals(); });

const search = () => page.one('[role="combobox"]');
const looked = async (query: string) => {
  await page.typeIn(search(), query);
  await new Promise((resolve) => setTimeout(resolve, 350));
  await page.settle();
};

it("closes the list, then empties the search, then lets the key go", async () => {
  await looked("alex");
  expect(search().getAttribute("aria-expanded")).toBe("true");
  expect([await page.pressKey("Escape"), search().value, search().getAttribute("aria-expanded")]).toEqual([true, "alex", "false"]);
  expect([await page.pressKey("Escape"), search().value]).toEqual([true, ""]);
  expect(await page.pressKey("Escape")).toBe(false);
});

it("empties a second search too, and does not bring the first one back", async () => {
  await looked("alex");
  await page.pressKey("ArrowDown");
  await page.pressKey("Enter");
  await looked("Can");
  expect(search().getAttribute("aria-expanded")).toBe("false");
  expect([await page.pressKey("Escape"), search().value, search().getAttribute("aria-expanded")]).toEqual([true, "", "false"]);
  expect(await page.pressKey("Escape")).toBe(false);
});
