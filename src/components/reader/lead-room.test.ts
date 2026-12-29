import { afterEach, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { leadRoom } from "./lead-room";

afterEach(() => vi.unstubAllGlobals());

it("keeps the widget column under what stands over the map, as tall as that is at the moment", () => {
  const set = new Map<string, string>();
  let sized = () => {}, watching = 0, height = 30.4;
  vi.stubGlobal("document", { body: { style: { setProperty: (name: string, value: string) => set.set(name, value), removeProperty: (name: string) => set.delete(name) } } });
  vi.stubGlobal("ResizeObserver", class {
    constructor(told: () => void) { sized = told; }
    observe() { watching += 1; sized(); }
    disconnect() { watching -= 1; }
  });
  const gone = leadRoom({ getBoundingClientRect: () => ({ height }) } as HTMLElement)!;
  expect(set.get("--reader-lead")).toBe("39px");
  height = 180;
  sized();
  expect(set.get("--reader-lead")).toBe("188px");
  height = 0;
  sized();
  expect(set.get("--reader-lead")).toBe("0px");
  gone();
  expect([set.size, watching]).toEqual([0, 0]);
});

it("is read by the column on narrow windows alone", () => {
  const sheet = readFileSync("src/components/widgets/Widgets.module.css", "utf8");
  const uses = sheet.split("--reader-lead").length - 1, narrow = /@media \(max-width: 770px\) \{\s*:global\(body\[data-map-reader\]\) \.rail \{([^}]*)\}/.exec(sheet)?.[1] ?? "";
  expect(narrow.split("--reader-lead").length - 1).toBe(2);
  expect(uses).toBe(2);
});
