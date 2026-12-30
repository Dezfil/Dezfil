import { expect, type Locator, type Page } from "@playwright/test";
import { captureBasis } from "../scripts/revision-fixtures.mjs";
import { decodePng } from "../src/lib/export/png-codec";
import { colourIn } from "../test-support/picture-pixels";
import { expectAnswer, type Seeded } from "../test-support/basemap-instance";
import { listAnswered } from "./support";

/** The data the preview maps draw: a dataset with points, one whose
 * geometry a person still has to choose, and a workflow that has run. */
export interface PreviewData { readonly table: string; readonly unread: string; readonly workflow: string; readonly step: string }

/** Puts that data into the shared project's workspace. */
export async function seedPreviewData({ api, project }: Pick<Seeded, "api" | "project">): Promise<PreviewData> {
  const upload = async (name: string, csv: string) => {
    const form = new FormData();
    form.append("file", new File([csv], `${name}.csv`, { type: "text/csv" }));
    return (expectAnswer(await api("POST", "/api/tables", { form }), 201, `upload ${name}`) as unknown as { name: string }).name;
  };
  const table = await upload("harbours", "name,berths,lon,lat\nnorth,4,0,1\nsouth,7,1,0\nwest,2,0,0\neast,9,1,1\n");
  const unread = await upload("surveyed", 'id,payload\n1,"POINT (0 0)"\n2,"POINT (1 1)"\n3,"POINT (0 1)"\n4,bad\n');
  const step = "harbours_kept";
  const workflow = (expectAnswer(await api("POST", "/api/recipes", { body: { name: "Keep the harbours", projectId: project } }), 201, "create the workflow") as unknown as { recipe: { id: string } }).recipe.id;
  const basis = async () => captureBasis(expectAnswer(await api("GET", `/api/recipes/${workflow}`), 200, "read the workflow"));
  expectAnswer(await api("POST", `/api/recipes/${workflow}/steps`, { basis: await basis(), body: { operation: "sql_step", parameters: { sql: `SELECT * FROM ${table}`, name: step } } }), 201, "add the step");
  const { run } = expectAnswer(await api("POST", `/api/recipes/${workflow}/runs`, { basis: await basis(), body: {} }), 202, "run the workflow") as unknown as { run: { id: string } };
  await expect.poll(async () => {
    const { runs } = expectAnswer(await api("GET", `/api/recipes/${workflow}/runs`), 200, "read the runs") as unknown as { runs: { id: string; outcome: string | null }[] };
    return runs.find((one) => one.id === run.id)?.outcome;
  }, { timeout: 60_000 }).toBe("completed");
  return { table, unread, workflow, step };
}

export interface PreviewSurface {
  readonly name: string;
  /** Whether a person draws an area on this one, for a query to stay inside. */
  readonly area?: "osm" | "overture";
  /** Opens it on a page of the workspace, and answers the map's element. */
  open(page: Page, data: PreviewData & { map: string }): Promise<Locator>;
}

const dialogWith = async (page: Page, dialog: string, source: string) => {
  const opened = page.getByRole("dialog", { name: dialog });
  await opened.getByText(source, { exact: true }).first().click();
  return opened.locator("canvas.maplibregl-canvas");
};
const inAddData = (source: string) => async (page: Page) => {
  await page.goto("/data");
  await listAnswered(page);
  await page.getByRole("button", { name: "Add data" }).first().click();
  return dialogWith(page, "Add data", source);
};
const inAddLayer = (source: string) => async (page: Page, { map }: { map: string }) => {
  await page.goto(`/maps/${map}`);
  await page.getByRole("button", { name: "Add layer", exact: true }).click();
  return dialogWith(page, "Add layer", source);
};
const mapTab = (page: Page) => page.getByRole("tab", { name: "Map", exact: true });
const preview = (page: Page) => page.locator("[data-preview-map]");

/** Every place that shows a preview map, the area pickers in each of the
 * two dialogs that carry them. */
export const PREVIEW_SURFACES: readonly PreviewSurface[] = [
  { name: "a dataset's page", async open(page, { table }) {
    await page.goto(`/tables/${table}`);
    await page.getByRole("tab", { name: "Map preview" }).click();
    return preview(page);
  } },
  { name: "a geometry choice", async open(page, { unread }) {
    await page.goto(`/tables/${unread}?geometry=set`);
    await expect(page.locator("[data-set-geometry-panel]").getByRole("button", { name: "Apply", exact: true })).toBeEnabled();
    await page.getByRole("tab", { name: "Map preview" }).click();
    await expect(page.locator("[data-choice-preview]")).toBeVisible();
    return preview(page);
  } },
  { name: "an SQL result", async open(page, { table }) {
    await page.goto("/sql");
    await page.locator(".cm-content").fill(`SELECT * FROM "${table}"`);
    await page.getByRole("button", { name: "Run query" }).click();
    await expect(page.getByRole("cell", { name: "north" })).toBeVisible();
    await mapTab(page).click();
    return preview(page);
  } },
  { name: "a table picked in the SQL workspace", async open(page, { table }) {
    await page.goto("/sql");
    await page.locator(`[data-name="${table}"]`).click();
    await expect(page.getByText("Preview", { exact: true })).toBeVisible();
    await mapTab(page).click();
    return preview(page);
  } },
  { name: "a workflow's Map tab", async open(page, { workflow, step }) {
    await page.goto(`/workflows/${workflow}`);
    await page.locator(`[data-node][data-name="${step}"] [data-v]`).first().click();
    await mapTab(page).click();
    return preview(page);
  } },
  { name: "OpenStreetMap in Add data", area: "osm", open: inAddData("OpenStreetMap") },
  { name: "Overture Maps in Add data", area: "overture", open: inAddData("Overture Maps") },
  { name: "OpenStreetMap in Add layer", area: "osm", open: inAddLayer("OpenStreetMap") },
  { name: "Overture Maps in Add layer", area: "overture", open: inAddLayer("Overture Maps") },
];

/** How much of a map a colour covers on screen, in pixels and as a share of
 * its surface from 0 to 1. */
export async function drawnIn(map: Locator, colour: readonly number[]): Promise<{ pixels: number; share: number }> {
  const image = decodePng(await map.screenshot({ animations: "allow" }));
  const { count } = colourIn(image, colour);
  return { pixels: count, share: count / (image.width * image.height) };
}

/** Waits until a map stands on `ground`: that colour shows between its data
 * and its controls. No other surface of the app has a ground's colour. */
export const expectGround = (map: Locator, ground: readonly number[]) =>
  expect.poll(async () => (await drawnIn(map, ground)).share, { message: `the map stands on rgb(${ground.join(", ")})` }).toBeGreaterThan(0.2);

/** Waits until a preview shows its points: the colour of data, let
 * through by as much as the preview lets its ground through. */
export async function expectPoints(map: Locator, ground: readonly number[]): Promise<void> {
  const token = await map.evaluate((element) => getComputedStyle(element).getPropertyValue("--data-1").trim());
  const ink = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(token);
  if (!ink) throw new Error(`The colour of data reads ${token}.`);
  const point = ink.slice(1).map((channel, i) => Number.parseInt(channel, 16) * 0.85 + ground[i] * 0.15);
  await expect.poll(async () => (await drawnIn(map, point)).pixels, { message: "the data is drawn" }).toBeGreaterThan(20);
}

/** Draws a triangle on an area picker and holds that a query gets it. No
 * source is asked: the browser answers the query itself. */
export async function drawArea(page: Page, map: Locator, source: "osm" | "overture"): Promise<void> {
  const query = `**/api/imports/${source}/preview`;
  await page.route(query, (route) => route.fulfill({ json: { geojson: { type: "FeatureCollection", features: [] }, featureCount: 0, truncated: false, cap: 2000 } }));
  // The map goes to where the data is first: on the whole world a triangle is too big to ask for.
  await expect(page.locator("[data-area-line]")).toContainText(" of up to ");
  await page.getByRole("radiogroup", { name: "Query area kind" }).getByRole("radio", { name: "Polygon", exact: true }).click();
  await page.getByRole("radiogroup", { name: "Polygon mode" }).getByRole("radio", { name: "Draw", exact: true }).click();
  const box = (await map.boundingBox())!;
  for (const [x, y] of [[0.4, 0.4], [0.6, 0.4], [0.5, 0.6]]) await map.click({ position: { x: box.width * x, y: box.height * y } });
  await page.keyboard.press("Enter");
  await expect(page.getByText("Drag corners to adjust")).toBeVisible();
  const asked = page.waitForRequest(query);
  await page.getByRole("button", { name: "Preview on map", exact: true }).click();
  const body = (await asked).postDataJSON() as { ring?: unknown[]; scope?: { ring?: unknown[] } };
  expect(body.ring ?? body.scope?.ring, "the drawn area reaches the query").toHaveLength(3);
}
