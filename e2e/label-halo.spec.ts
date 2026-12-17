// A label's halo width is in screen pixels: an Automatic label at 12 px
// draws a 1.5 px edge in the light and the dark tone, a label's own halo of
// 3 draws 3 px and of 1.5 draws 1.5 px, and a 6 px label's widest halo
// reaches about a quarter of its size and stops short of 3. Read in a real
// render of the builder at one device pixel per CSS pixel.
//
// The read (`halosOf` in `label-probes.ts`): every label is one upright
// stroke, "I", over a flat district of pure blue, so each pixel near it is
// a mix of three known colours (district, halo, text) and solves for the
// halo's share. Summed across a row through the middle of the stroke and
// halved, that share is the edge's width on one side. A 12 px label's edge
// is softened over less than half a pixel, so where it falls between pixel
// centres moves one label's read by up to a pixel; labels are placed at
// fractions of a pixel spread evenly over the whole pixel (two rows of 16,
// 30 1/16 px apart, so each row steps through the pixel in sixteenths), and
// the read is their mean. The spread is checked, not assumed: each row's
// spacing, fitted over its 16 labels, must be the one set, within a
// twentieth of a pixel, so the camera put them where they were meant to be.
//
// Tolerance a quarter pixel: the soft edge at 12 px spans about 0.23 px each
// side of its half-way point, the sixteen phases leave a few hundredths of
// a pixel of the grid in the mean, and the glyph's distance field is good
// to about half an atlas pixel, 0.1 px at 12 px. A halo reaching close to
// where the field ends reads wider: the atlas is drawn minified, through
// its smaller copies, and their averaging lifts the field there, so 3 at
// 12 px reads about 3.2 px while 1.5 to 2.5 read within a few hundredths.
// The halo widths of the build before this change were about a seventh of
// these (1.5 drew 0.21 px), so either side of the quarter pixel is a
// different meaning, not noise.
//
// The upgrade case keeps an earlier label's look across the upgrade. It runs
// twice on one data folder, with DEZFIL_E2E_HALO_UPGRADE_FILE naming a file
// outside it: first with DEZFIL_E2E_HALO_UPGRADE=before against a build from
// before the label paint choices, which seeds six maps (white text with a red
// halo of width 0, 1 and 3, at 12 and 24 px) and reads them; then, with the
// server stopped and this build started on the same folder, with
// DEZFIL_E2E_HALO_UPGRADE=after, which reads them again, checks each width
// is answered as the pixels it drew, and compares. Without the variable it
// skips. What is read is the halo's reach: how far the label's whole width
// grows past the same label with no halo, each side, both read on one build.
// At 24 px the reach after the upgrade is the reach before it. At 12 px the
// earlier build's lighter stroke is minified below its own width (a bare
// stroke covers about 0.7 px where its glyph is about 1.2 px wide) and the
// halo's colour shows inside it, so the earlier label read about twice its
// width's pixels there; this build draws its heavier stroke whole and the
// halo at the pixels the width drew, which is what is checked, the earlier
// reach reported beside it. The tolerance is a tenth of a pixel: both builds
// draw the halo the same distance out in the glyph atlas, at the same
// places, and the sixteen phases hold the grid to a few hundredths.
//
// Run with DEZFIL_BASE_URL at an isolated instance on a fresh data folder;
// the basemaps are answered as flat grounds here.
import { readFile, writeFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import {
  RECIPES,
  deckShot,
  describeHalos,
  haloSummary,
  halosOf,
  stubStyles,
  type RGB,
} from "./label-probes";
import { runTag } from "./sharing-support";
import { addLayer, createMap, patchLayer, patchMap, readLayer } from "./support";

const TAG = runTag();
const CENTRE = { lng: 13.4, lat: 52.52 };
const VIEW = { lng: CENTRE.lng, lat: CENTRE.lat, zoom: 14, pitch: 0, bearing: 0 };
/** At zoom 14 the world is 512 x 2^14 pixels around. */
const PX_PER_DEGREE = (512 * 2 ** 14) / 360;
const PER_ROW = 16;
const STEP_PX = 30 + 1 / PER_ROW;
const ROW_LAT = 0.0006;
const LABELS = 2 * PER_ROW;
const DISTRICT: RGB = [0, 0, 255];
const OWN = { text: [255, 255, 255] as RGB, halo: [255, 0, 0] as RGB };
const TOLERANCE = 0.25;
const UPGRADE_TOLERANCE = 0.1;

const rgba = (c: RGB, a = 1) => ({ r: c[0], g: c[1], b: c[2], a });

/** Two rows of 16 single strokes, spread over a pixel's fractions. */
function strokes(): string {
  const lines = ["name,lon,lat"];
  for (let row = 0; row < 2; row += 1) {
    for (let k = 0; k < PER_ROW; k += 1) {
      const px = (k - (PER_ROW - 1) / 2) * STEP_PX;
      lines.push(`I,${(CENTRE.lng + px / PX_PER_DEGREE).toFixed(10)},${(CENTRE.lat + (row ? -ROW_LAT : ROW_LAT)).toFixed(10)}`);
    }
  }
  return `${lines.join("\n")}\n`;
}

async function uploadStrokes(page: Page, table: string) {
  const upload = await page.request.post("/api/tables", {
    multipart: { file: { name: `${table}.csv`, mimeType: "text/csv", buffer: Buffer.from(strokes()) } },
  });
  expect(upload.status(), await upload.text()).toBe(201);
}

/** A map of the strokes over a blue district, labelled as given. */
async function seedMap(page: Page, name: string, table: string, basemap: string, label: Record<string, unknown>) {
  const id = await createMap(page, name);
  await patchMap(page, id, { viewport: VIEW, basemap });
  const district = await addLayer(page, id, "district", `SELECT ST_MakeEnvelope(${CENTRE.lng - 0.0125}, ${CENTRE.lat - 0.0012}, ${CENTRE.lng + 0.0125}, ${CENTRE.lat + 0.0012}) AS geometry`);
  await patchLayer(page, district, {
    style: { fill: { type: "constant", color: rgba(DISTRICT) }, fillOpacity: 1, stroke: rgba(DISTRICT), strokeOpacity: 0, strokeWidth: 0, pointRadius: 1, opacity: 1 },
  });
  const labels = await addLayer(page, id, "strokes", `SELECT * FROM ${table}`);
  await patchLayer(page, labels, {
    style: {
      fill: { type: "constant", color: rgba([0, 0, 0], 0) }, fillOpacity: 0, stroke: rgba([0, 0, 0], 0), strokeOpacity: 0,
      strokeWidth: 0, pointRadius: 1, opacity: 1,
      label: { attribute: "name", density: 1, ...label },
    },
  });
  return { id, labels };
}

/** Open a map in the builder and read its labels' halos once every label
 * is drawn and two reads in a row agree. */
async function readHalos(page: Page, id: string, colours: { text: RGB; halo: RGB }, where: string) {
  await page.goto(`/maps/${id}`);
  expect(await page.evaluate(() => window.devicePixelRatio)).toBe(1);
  let shot: Buffer | null = null;
  let summary: ReturnType<typeof haloSummary> | null = null;
  let previous = NaN;
  await expect
    .poll(async () => {
      shot = await deckShot(page);
      summary = haloSummary(await halosOf(page, shot, { ...colours, ground: DISTRICT }));
      const settled = summary.n === LABELS && Math.abs(summary.mean - previous) < 0.005;
      previous = summary.mean;
      return settled;
    }, { message: `${where}: all ${LABELS} labels drawn and read alike twice`, timeout: 30_000, intervals: [500] })
    .toBe(true)
    .catch(async (error: Error) => {
      if (shot) await writeFile(test.info().outputPath(`${where.replace(/\W+/g, "-")}.png`), shot);
      throw new Error(`${error.message}\n${where}: ${summary ? describeHalos(summary) : "no picture"}`);
    });
  const slug = where.replace(/\W+/g, "-");
  await writeFile(test.info().outputPath(`${slug}.png`), shot!);
  await writeFile(test.info().outputPath(`${slug}.json`), JSON.stringify(summary, null, 2));
  const found = summary!;
  console.log(`${where}: ${describeHalos(found)}`);
  for (const step of found.spacing) {
    expect(Math.abs(step - STEP_PX), `${where}: the labels stand where they were set. ${describeHalos(found)}`).toBeLessThanOrEqual(0.05);
  }
  expect(found.off, `${where}: every pixel read is a mix of the three colours. ${describeHalos(found)}`).toBe(0);
  return found;
}

test.describe("halo widths in pixels", () => {
  test.describe.configure({ mode: "serial" });
  const table = `lh_${TAG}`;

  test.beforeAll(async ({ browser, baseURL }) => {
    if (process.env.DEZFIL_E2E_HALO_UPGRADE) return;
    if (!baseURL || new URL(baseURL).port === "3000") throw new Error("Use an isolated instance.");
    const context = await browser.newContext();
    const page = await context.newPage();
    await stubStyles(context);
    await page.goto("/maps");
    await uploadStrokes(page, table);
    await context.close();
  });

  test.beforeEach(() => {
    test.skip(!!process.env.DEZFIL_E2E_HALO_UPGRADE, "the upgrade run reads only its own maps");
  });

  test("an Automatic label at 12 px draws a 1.5 px edge in the light and the dark tone", async ({ page, context }) => {
    test.setTimeout(180_000);
    await stubStyles(context);
    await page.goto("/maps");
    for (const tone of ["light", "dark"] as const) {
      // Automatic for both parts: no choice and no colour sent.
      const { id } = await seedMap(page, `Halo Automatic ${tone} ${TAG}`, table, tone, { size: 12 });
      const read = await readHalos(page, id, RECIPES[tone], `Automatic, ${tone} tone, 12 px`);
      await expect(page.locator("[data-label-tone]").first()).toHaveAttribute("data-label-tone", tone);
      expect.soft(Math.abs(read.mean - 1.5), `Automatic, ${tone}: ${describeHalos(read)}`).toBeLessThanOrEqual(TOLERANCE);
    }
  });

  test("a label's own halo of 3 at 12 px draws 3 px, 1.5 draws 1.5, and a 6 px label's widest reaches a quarter of its size and stops short of 3", async ({ page, context }) => {
    test.setTimeout(240_000);
    await stubStyles(context);
    await page.goto("/maps");
    const own = (width: number, size: number) => ({ size, color: rgba(OWN.text), haloWidth: width, haloColor: rgba(OWN.halo) });
    // Near the top of the scale a 12 px label's halo reaches close to where
    // its glyphs' distance field ends, and there it draws about a fifth of a
    // pixel wide (3.22 measured); that much more is allowed above it, not
    // below. The earlier build drew 0.77 here.
    const cases: [string, number, number, number][] = [
      ["own 3 at 12 px", 3, 12, 0.45],
      ["own 1.5 at 12 px", 1.5, 12, TOLERANCE],
    ];
    for (const [name, width, size, above] of cases) {
      const { id } = await seedMap(page, `Halo ${name} ${TAG}`, table, "light", own(width, size));
      const read = await readHalos(page, id, OWN, name);
      // Soft, so every case is read and reported even when one is off.
      expect.soft(read.mean, `${name}, not narrower: ${describeHalos(read)}`).toBeGreaterThanOrEqual(width - TOLERANCE);
      expect.soft(read.mean, `${name}, not wider: ${describeHalos(read)}`).toBeLessThanOrEqual(width + above);
    }
    // A 6 px label's glyphs hold a halo of about a quarter of its size at
    // most: the widest it draws reaches that, and stops short of 3.
    const name = "own 3 at 6 px";
    const { id } = await seedMap(page, `Halo ${name} ${TAG}`, table, "light", own(3, 6));
    const read = await readHalos(page, id, OWN, name);
    expect.soft(read.mean, `${name} reaches a quarter of its size: ${describeHalos(read)}`).toBeGreaterThanOrEqual(6 / 4 - TOLERANCE);
    expect.soft(read.mean, `${name} stops short of 3: ${describeHalos(read)}`).toBeLessThan(3 - TOLERANCE);
  });
});

test.describe("an earlier label across the upgrade", () => {
  const phase = process.env.DEZFIL_E2E_HALO_UPGRADE;
  const file = process.env.DEZFIL_E2E_HALO_UPGRADE_FILE;
  /** Width and size of each earlier label, and the pixels its width drew;
   * width 0, no halo, at each size, is what the others' reach is read
   * against. */
  const EARLIER = [
    { width: 0, size: 12 },
    { width: 1, size: 12 },
    { width: 3, size: 12 },
    { width: 0, size: 24 },
    { width: 1, size: 24 },
    { width: 3, size: 24 },
  ].map((c) => ({ ...c, pixels: Math.round(((c.width * 3 * c.size) / 256) * 10_000) / 10_000 }));

  interface Read { ink: number; share: number; text: number }
  interface Seeded { id: string; labels: string; width: number; size: number; pixels: number; before: Read }

  const nameOf = (c: { width: number; size: number }) => `earlier ${c.width} at ${c.size} px`;
  const readOf = (found: ReturnType<typeof haloSummary>): Read => ({ ink: found.ink, share: found.mean, text: found.text });
  /** How far the halo reaches past the bare label of the same size, each
   * side: half the difference of their whole widths, both read on one
   * build, so a heavier or lighter stroke between the builds cancels. */
  const reach = (all: { width: number; size: number; read: Read }[], c: { width: number; size: number; read: Read }) =>
    (c.read.ink - all.find((o) => o.width === 0 && o.size === c.size)!.read.ink) / 2;

  test("keeps its edge and reads its width as the pixels it drew", async ({ page, context }) => {
    test.skip(phase !== "before" && phase !== "after", "set DEZFIL_E2E_HALO_UPGRADE to before or after, with DEZFIL_E2E_HALO_UPGRADE_FILE");
    if (!file) throw new Error("DEZFIL_E2E_HALO_UPGRADE_FILE names where the two runs meet.");
    test.setTimeout(300_000);
    await stubStyles(context);
    await page.goto("/maps");

    if (phase === "before") {
      const table = `lu_${TAG}`;
      await uploadStrokes(page, table);
      const seeded: Seeded[] = [];
      for (const c of EARLIER) {
        const { id, labels } = await seedMap(page, `Halo ${nameOf(c)} ${TAG}`, table, "light", {
          size: c.size, color: rgba(OWN.text), haloWidth: c.width, haloColor: rgba(OWN.halo),
        });
        const read = await readHalos(page, id, OWN, `${nameOf(c)}, before`);
        const layer = await readLayer<{ style: { label: Record<string, unknown> } }>(page, labels);
        await writeFile(test.info().outputPath(`${nameOf(c).replace(/\W+/g, "-")}-before.label.json`), JSON.stringify(layer.style.label, null, 2));
        seeded.push({ id, labels, ...c, before: readOf(read) });
      }
      await writeFile(file, JSON.stringify(seeded, null, 2));
      return;
    }

    const seeded = JSON.parse(await readFile(file, "utf8")) as Seeded[];
    expect(seeded).toHaveLength(EARLIER.length);
    const after: (Seeded & { read: Read })[] = [];
    for (const c of seeded) {
      const layer = await readLayer<{ style: { label: Record<string, unknown> } }>(page, c.labels);
      await writeFile(test.info().outputPath(`${nameOf(c).replace(/\W+/g, "-")}-after.label.json`), JSON.stringify(layer.style.label, null, 2));
      expect.soft(layer.style.label, `${nameOf(c)}: read back`).toMatchObject({
        textPaint: "own", haloPaint: "own", haloWidth: c.pixels, size: c.size,
      });
      after.push({ ...c, read: readOf(await readHalos(page, c.id, OWN, `${nameOf(c)}, after`)) });
    }
    const before = seeded.map((c) => ({ ...c, read: c.before }));
    const rows: string[] = [];
    for (const [i, c] of after.entries()) {
      if (c.width === 0) continue;
      const was = reach(before, before[i]);
      const now = reach(after, c);
      rows.push(
        `${nameOf(c)} (${c.pixels} px): reach ${was.toFixed(3)} then ${now.toFixed(3)} px; ` +
        `halo colour ${c.before.share.toFixed(3)} then ${c.read.share.toFixed(3)} px; stroke ${c.before.text.toFixed(2)} then ${c.read.text.toFixed(2)} px`,
      );
      expect.soft(Math.abs(now - c.pixels), `the pixels the width drew. ${rows.at(-1)}`).toBeLessThanOrEqual(UPGRADE_TOLERANCE);
      if (c.size >= 24) expect.soft(Math.abs(now - was), `as before. ${rows.at(-1)}`).toBeLessThanOrEqual(UPGRADE_TOLERANCE);
    }
    console.log(rows.join("\n"));
    await writeFile(test.info().outputPath("upgrade.txt"), `${rows.join("\n")}\n`);
  });
});
