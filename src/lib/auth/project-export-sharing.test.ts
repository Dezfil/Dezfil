import { readDocumentRevision as readEditRevision } from "@/lib/metadata/revisions";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import JSZip from "jszip";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { exportRows, treeRows, type TreeRow } from "@/components/projects/export-model";
import { DATASET_FORMATS } from "@/lib/export/dataset-format";
import { archiveFiles } from "@/lib/export/project-archive";
import { closeMetadataDb, metadataDb } from "@/lib/metadata/db";
import { resetQueryInstance } from "@/lib/duckdb";
import { ingestFile } from "@/lib/ingest/ingest";
import { addStep, createRecipe } from "@/lib/metadata/recipes";
import { fileRecipe } from "@/lib/metadata/projects";
import { createMap } from "@/lib/map-service";
import { createLayer } from "@/lib/layer-service";
import { dataDir } from "@/lib/config";
import { testAccountRequest, testAccountScope } from "@/lib/test-support/accounts";
import { shareProject } from "@/lib/test-support/sharing";
import type { DataTable } from "@/lib/metadata/tables";
import type { AccountScope } from "./scope";

/**
 * A shared project's archive. Ada owns project P (Bob an editor, Vic a
 * viewer), her `roads`, a map and a workflow filed in it; Bob filed a `roads`
 * of his own there. Everyone who reaches P exports it; two people's `roads`
 * become two entries named as the exporter types them, the manifest says
 * whose each is, and the map and workflow documents carry their SQL home. The
 * export dialog says every file's name before the archive exists, so what it
 * lists is held against what the archive holds.
 */
const initialDir = process.env.DEZFIL_DATA_DIR!;
let directory: string;
let scopes: Record<string, AccountScope>;
let tables: Record<string, DataTable>;
let ids: Record<string, string>;
beforeEach(async () => {
  directory = await mkdtemp(path.join(initialDir, "project-export-sharing-"));
  vi.stubEnv("DEZFIL_DATA_DIR", directory);
  closeMetadataDb(); resetQueryInstance();
  scopes = Object.fromEntries(["ada", "bob", "vic", "cyd"].map((id) => [id, testAccountScope(undefined, id)]));
  tables = {};
  for (const owner of ["ada", "bob"]) {
    const file = path.join(directory, `${owner}.csv`);
    await writeFile(file, `sentinel,lon,lat\n${owner} roads,1,2\n`);
    tables[owner] = await ingestFile(scopes[owner], file, "roads.csv");
  }
  shareProject("ada", "P", [["bob", "editor"], ["vic", "viewer"]], [tables.ada.id, tables.bob.id]);
  const map = createMap(scopes.ada, "Survey", "P");
  await createLayer(scopes.ada, map.id, { name: "Roads", sql: "SELECT * FROM roads" }, { expectedRevision: readEditRevision({ kind: "map", id: map.id })?.editRevision });
  const recipe = createRecipe(scopes.ada, "Staging").id;
  fileRecipe(recipe, "P");
  addStep(recipe, { operation: "sql_step", parameters: { sql: "SELECT * FROM roads", name: "staged" } });
  ids = { map: map.id, recipe };
});
afterEach(async () => { closeMetadataDb(); resetQueryInstance(); vi.unstubAllEnvs(); await rm(directory, { recursive: true, force: true }); });

async function exportAs(account: string, project: string, body: Record<string, unknown>) {
  const { POST } = await import("@/app/api/projects/[id]/export/route");
  const request = testAccountRequest(new Request(`http://instance.test/api/projects/${project}/export`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ file: "p", ...body }),
  }), undefined, account);
  const response = await POST(request, { params: Promise.resolve({ id: project }) });
  if (response.status !== 200) return { status: response.status, body: await response.json(), zip: null };
  return { status: 200, body: null, zip: await JSZip.loadAsync(Buffer.from(await response.arrayBuffer())) };
}
/** What the export dialog works its file list out from, read as it reads it. */
async function dialogRows(account: string, project: string) {
  const read = async (get: (request: Request) => Promise<Response>, url: string) =>
    (await get(testAccountRequest(new Request(`http://instance.test${url}`), undefined, account))).json();
  return exportRows({
    projectId: project,
    maps: await read((await import("@/app/api/maps/route")).GET, `/api/maps?project=${project}`),
    tables: await read((await import("@/app/api/tables/route")).GET, `/api/tables?project=${project}`),
    recipes: (await read((await import("@/app/api/recipes/route")).GET, "/api/recipes")).recipes,
    me: account,
  });
}
/** The file list as whole paths, the folders above each file joined on. */
function listed(rows: TreeRow[]): string[] {
  const above: string[] = [];
  return rows.flatMap((row) => {
    above[row.depth] = row.label;
    return row.kind === "file" ? [above.slice(0, row.depth + 1).join("")] : [];
  });
}
const entries = (zip: JSZip) => Object.keys(zip.files).filter((name) => !name.endsWith("/")).sort();

const everything = () => ({ maps: [ids.map], workflows: [ids.recipe], datasets: [tables.ada.id, tables.bob.id] });
const json = async (zip: JSZip, name: string) => JSON.parse(await zip.file(`p.dezfil/${name}`)!.async("string"));

describe("exporting a shared project", () => {
  it("is open to a viewer, with every dataset its own entry under the name the exporter types", async () => {
    const { status, zip } = await exportAs("vic", "P", everything());
    expect(status).toBe(200);
    expect(entries(zip!)).toEqual([
      "p.dezfil/datasets/ada.roads.parquet", "p.dezfil/datasets/bob.roads.parquet",
      "p.dezfil/maps/survey.json", "p.dezfil/project.json", "p.dezfil/workflows/staging.json",
    ]);
    const manifest = await json(zip!, "project.json");
    expect(manifest.exportedBy).toEqual({ sqlName: "vic" });
    const byName = (a: unknown[], b: unknown[]) => String(a[1]).localeCompare(String(b[1]));
    expect(manifest.contents.datasets.map((d: Record<string, unknown>) => [d.id, d.qualifiedName, d.owner, d.file]).sort(byName)).toEqual([
      [tables.ada.id, "ada.roads", { name: "ada", sqlName: "ada" }, "datasets/ada.roads.parquet"],
      [tables.bob.id, "bob.roads", { name: "bob", sqlName: "bob" }, "datasets/bob.roads.parquet"],
    ]);
    for (const owner of ["ada", "bob"]) {
      const stored = await readFile(path.join(dataDir(), tables[owner].file));
      expect(Buffer.compare(await zip!.file(`p.dezfil/datasets/${owner}.roads.parquet`)!.async("nodebuffer"), stored)).toBe(0);
    }
    expect((await json(zip!, "maps/survey.json")).home).toBe("ada");
    expect((await json(zip!, "workflows/staging.json")).home).toBe("ada");
  });

  it("names the exporter's own dataset plainly and converts each by its identity", async () => {
    const own = await exportAs("ada", "P", { datasets: [tables.ada.id, tables.bob.id] });
    expect((await json(own.zip!, "project.json")).contents.datasets.map((d: { file: string }) => d.file).sort())
      .toEqual(["datasets/bob.roads.parquet", "datasets/roads.parquet"]);
    const converted = await exportAs("bob", "P", { datasets: [tables.ada.id, tables.bob.id], datasetFormat: "geojson" });
    expect(await converted.zip!.file("p.dezfil/datasets/ada.roads.geojson")!.async("string")).toContain("ada roads");
    const mine = await converted.zip!.file("p.dezfil/datasets/roads.geojson")!.async("string");
    expect(mine).toContain("bob roads");
    expect(mine).not.toContain("ada roads");
  });

  it.each(["ada", "bob", "vic"].flatMap((who) => DATASET_FORMATS.map((format) => [who, format] as const)))(
    "holds exactly the files the dialog lists before it is made, for %s as %s",
    async (who, format) => {
      // Two maps and two workflows of one name, made in the same moment.
      const made = "2026-10-01T10:00:00.000Z";
      for (const name of ["Survey", "Survey"]) createMap(scopes.ada, name, "P");
      for (const name of ["Staging", "Staging"]) fileRecipe(createRecipe(scopes.ada, name).id, "P");
      for (const table of ["maps", "recipes"]) metadataDb().prepare(`UPDATE ${table} SET created_at = ?`).run(made);

      const rows = await dialogRows(who, "P");
      expect([rows.maps.length, rows.workflows.length, rows.datasets.length]).toEqual([3, 3, 2]);
      // Everything, and a choice that leaves the first of each kind out.
      for (const from of [0, 1]) {
        const chosen = { maps: rows.maps.slice(from), workflows: rows.workflows.slice(from), datasets: rows.datasets.slice(from) };
        const ids = (of: { id: string }[]) => of.map((row) => row.id);
        const { zip } = await exportAs(who, "P", {
          maps: ids(chosen.maps), workflows: ids(chosen.workflows), datasets: ids(chosen.datasets), datasetFormat: format,
        });
        expect(listed(treeRows({ file: "p", ...chosen, datasetSize: null, datasetFormat: format })).sort()).toEqual(entries(zip!));
        // Each file is the one the dialog names it for, not only a file of that name.
        const manifest = await json(zip!, "project.json");
        const files = archiveFiles(chosen, format);
        for (const kind of ["maps", "workflows", "datasets"] as const) {
          expect(new Map(manifest.contents[kind].map((m: { id: string; file: string }) => [m.id, m.file])))
            .toEqual(new Map(chosen[kind].map((row, i) => [row.id, files[kind][i]])));
        }
      }
    },
  );

  it("answers an outsider exactly as a project that never existed", async () => {
    const hidden = await exportAs("cyd", "P", everything());
    const never = await exportAs("cyd", "never-existed", everything());
    expect(hidden.status).toBe(404);
    expect(hidden).toEqual(never);
  });
});
