import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SignedIn } from "../sharing/signed-in";
import { installDomHost, type HostElement } from "../testing/dom-host";
import { leftOutLines } from "./DataLeftOut";
import { ExportProjectDialog } from "./ExportProjectDialog";

/**
 * The export dialog as Lena opens it on a project she shares with Jonas: each
 * dataset says whose it is and what made it, the first line what the archive
 * is good for in the picked format, and the review names every file as the
 * archive does.
 */

const lena = { name: "Lena Vogel", sqlName: "lena" };
const jonas = { name: "Jonas Weber", sqlName: "jonas" };
const table = (id: string, name: string, owner: typeof lena, source: string, geometryColumn: string | null = "geom") => ({
  id, name, qualifiedName: owner === lena ? name : `${owner.sqlName}.${name}`, owner, source,
  sizeBytes: 2048, projectIds: ["p1"], geometryColumn, geometryType: geometryColumn && "POINT",
});
const step = (id: string) => ({ output: { id }, otherOutputs: [] });
const ANSWERS: Record<string, unknown> = {
  "/api/maps?project=p1": [{ id: "m1", name: "Bike lane gaps", layerCount: 2, publishedAt: null }],
  "/api/tables?project=p1": [
    table("t1", "gaps", jonas, "operation"), table("t2", "gaps", lena, "operation"),
    table("t3", "counts", jonas, "upload", null), table("t4", "lanes", lena, "upload"),
  ],
  "/api/recipes": { recipes: [
    { id: "w1", name: "Find the gaps", origin: "workflow", projectId: "p1", steps: [step("t1")] },
    { id: "r1", name: "Buffer", origin: "builder", projectId: null, steps: [step("t2")] },
  ] },
  "/api/projects": [{ id: "p1", name: "Kiezblocks" }],
  "/api/maps/m1/dependencies": { datasets: [
    { id: "t4", qualifiedName: "lanes" }, { id: "t3", qualifiedName: "jonas.counts" }, { id: "t9", qualifiedName: "gaps_sketch" },
  ], unavailable: 1 },
};

/** Held back until the test lets an answer go, by its address. */
const held = new Map<string, Promise<void>>();
let host: ReturnType<typeof installDomHost>;
let root: ReturnType<typeof createRoot>;
beforeEach(async () => {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (!(url in ANSWERS)) throw new Error(`unexpected ${url}`);
    await held.get(url);
    return { ok: true, status: 200, json: async () => ANSWERS[url] };
  }));
  host = installDomHost();
  const container = host.document.createElement("div");
  host.document.body.appendChild(container);
  root = createRoot(container as unknown as Element);
  await open();
});
const open = () => act(async () => {
  root.render(
    <SignedIn account={lena}>
      <ExportProjectDialog projectId="p1" projectName="Kiezblocks" onClose={() => {}} onDone={() => {}} />
    </SignedIn>,
  );
  await new Promise((r) => setTimeout(r, 0));
});
afterEach(() => {
  act(() => root.unmount());
  host.uninstall();
  vi.unstubAllGlobals();
});
const all = (selector: string) => host.document.querySelectorAll(selector);
const press = (words: string) => act(async () => { all("button").find((b) => b.textContent === words)!.click(); });
const files = () => all("[data-tree]")[0].querySelectorAll('[data-depth="2"]').map((r) => r.textContent);
async function choose(el: HostElement, value: string) {
  const key = Object.keys(el).find((k) => k.startsWith("__reactProps$"))!;
  await act(async () => (el as unknown as Record<string, { onChange: (e: unknown) => void }>)[key].onChange({ target: { value } }));
}

describe("the export of a shared project", () => {
  it("says whose each dataset is, and what made it", () => {
    expect(all("[data-export-sub]").map((s) => s.textContent)).toEqual([
      "Jonas Weber’s · Made by a workflow", "Made with a tool", "Jonas Weber’s dataset",
    ]);
    expect(all("[data-export-sub]")[0].querySelector("b")!.textContent).toBe("Jonas Weber");
  });

  it("names each file as the archive does, in the picked format, and says what it is good for", async () => {
    const first = () => all("p")[0].textContent;
    expect(first()).toBe("One .zip file. The datasets, as GeoParquet, can be uploaded to any Dezfil. Maps and workflows are JSON, to keep.");
    await press("Next");
    expect(files()).toEqual([
      "bike-lane-gaps.json", "find-the-gaps.json",
      "jonas.gaps.parquet", "gaps.parquet", "jonas.counts.parquet", "lanes.parquet",
    ]);
    await choose(all("select")[0], "geojson");
    expect(files().slice(2)).toEqual(["jonas.gaps.geojson", "gaps.geojson", "jonas.counts.csv", "lanes.geojson"]);
    expect(first()).toContain("The datasets, as GeoJSON or CSV, can be uploaded");
  });

  it("says which map reads a dataset that is not in the file", async () => {
    const lines = () => all("[data-left-out]").map((line) => line.textContent);
    await press("Next");
    // One is Lena's own and in no project, and one is out of her reach.
    const unseen = "Bike lane gaps reads a dataset that is deleted or not shared with you. It is not included.";
    expect(lines()).toEqual(["Bike lane gaps reads gaps_sketch, which is not included.", unseen]);
    await press("Back");
    // No dataset, but the map stays.
    await act(async () => { all("button").filter((b) => b.textContent === "None")[2].click(); });
    await press("Next");
    expect(lines()).toEqual(["Bike lane gaps reads lanes, jonas.counts and gaps_sketch, which are not included.", unseen]);
  });

  it("says that it is still checking until every map has its answer", async () => {
    const maps = ANSWERS["/api/maps?project=p1"] as object[], more = [{ id: "m2", name: "Trees", layerCount: 1, publishedAt: null }, { id: "m3", name: "Empty", layerCount: 0, publishedAt: null }];
    maps.push(...more);
    ANSWERS["/api/maps/m2/dependencies"] = { datasets: [{ id: "t8", qualifiedName: "trees" }], unavailable: 0 };
    const go: Record<string, () => void> = {};
    for (const id of ["m1", "m2"]) held.set(`/api/maps/${id}/dependencies`, new Promise((resolve) => { go[id] = resolve; }));
    const shown = () => [all("[data-left-out]").length, all("[data-checking]").map((line) => line.textContent.trim())];
    const answer = (id: string) => act(async () => { go[id](); await new Promise((r) => setTimeout(r, 0)); });
    try {
      act(() => root.unmount());
      root = createRoot(host.document.body.querySelector("div") as unknown as Element);
      await open();
      await press("Next");
      const checking = ["Checking which datasets the maps read…"];
      expect(shown()).toEqual([0, checking]);
      await answer("m1");
      expect(shown()).toEqual([2, checking]);
      await answer("m2");
      expect(shown()).toEqual([3, []]);
    } finally { maps.splice(-more.length); held.clear(); }
  });

  it("names three datasets and counts the rest, and says where it cannot tell", () => {
    const named = new Map(["a", "b", "c", "d", "e"].map((name) => [name, name])), all = new Set(named.keys());
    expect(leftOutLines("Trees", { named, unavailable: 0 }, new Set())).toEqual(["Trees reads a, b, c and 2 more, which are not included."]);
    expect(leftOutLines("Trees", { named, unavailable: 0 }, all)).toEqual([]);
    expect(leftOutLines("Trees", { named, unavailable: 2 }, all)).toEqual(["Trees reads 2 datasets that are deleted or not shared with you. They are not included."]);
    expect(leftOutLines("Trees", null, new Set())).toEqual(["Couldn’t check which datasets Trees reads."]);
  });
});
