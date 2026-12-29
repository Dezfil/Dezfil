import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SignedIn } from "../sharing/signed-in";
import { installDomHost, type HostElement } from "../testing/dom-host";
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
};

let host: ReturnType<typeof installDomHost>;
let root: ReturnType<typeof createRoot>;
beforeEach(async () => {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (!(url in ANSWERS)) throw new Error(`unexpected ${url}`);
    return { ok: true, status: 200, json: async () => ANSWERS[url] };
  }));
  host = installDomHost();
  const container = host.document.createElement("div");
  host.document.body.appendChild(container);
  root = createRoot(container as unknown as Element);
  await act(async () => {
    root.render(
      <SignedIn account={lena}>
        <ExportProjectDialog projectId="p1" projectName="Kiezblocks" onClose={() => {}} onDone={() => {}} />
      </SignedIn>,
    );
    await new Promise((r) => setTimeout(r, 0));
  });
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
});
