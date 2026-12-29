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
  const own = readFileSync("src/components/reader/MapReader.module.css", "utf8"), shared = readFileSync("src/components/widgets/Widgets.module.css", "utf8");
  const narrow = /@media \(max-width: 770px\) \{\s*:global\(body\[data-map-reader\]\) \{([^}]*)\}/.exec(own)?.[1] ?? "";
  expect(narrow).toContain("--rail-lead: var(--reader-lead, 0px);");
  expect(own.split("--rail-lead").length - 1).toBe(1);
  const rail = /:global\(body\[data-map-reader\]\) \.rail \{([^}]*)\}/.exec(shared)?.[1] ?? "";
  expect(rail.split("--rail-lead, 0px").length - 1).toBe(2);
});
