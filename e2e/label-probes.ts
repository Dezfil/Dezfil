// Probes for map labels as a surface really draws them, shared by the label
// specs: which face and weight each glyph was drawn in, whether that face had
// arrived when it was, and how much of a colour an image holds.
//
// deck.gl draws every glyph a text layer needs once into a font atlas, through
// a 2D canvas whose `font` names the face and weight, and draws the map's text
// from that atlas. A record of those draws therefore says what a page's labels
// asked for, glyph by glyph, and `document.fonts.check` at the moment of each
// draw says whether that face was there to draw with or the glyph fell back.
// The record is the page's own; nothing in the product is changed or read
// from inside.
//
// The paint of an automatic label is read the same way on every surface:
// one label drawn over a district of a middle tone, the text colour counted
// inside its strokes, the halo as the district's colour pulled toward the
// halo's around them. deck draws the halo as the text's outline, a share of
// the glyph's distance field, a band as many pixels wide as the halo's
// width; the labels read this way are drawn large, so their strokes hold
// enough pixels of the text colour to count.
//
// A halo's width is read apart, in pixels: see `halosOf` below.
import type { BrowserContext, Page } from "@playwright/test";
import { routeHouse } from "./support";

export interface DrawnGlyph {
  /** The family the glyph was asked in: the first name of the font list. */
  family: string;
  weight: number;
  /** The size it was drawn at, in pixels: a text atlas draws at 64. */
  size: number;
  text: string;
  /** Whether the face it was asked in had loaded when it was drawn. */
  loaded: boolean;
  /** Milliseconds since the document started. */
  at: number;
}

/** Record every glyph the context's pages draw into a 2D canvas. */
export async function recordGlyphs(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    const drawn: string[] = [];
    (window as unknown as { __glyphsDrawn: string[] }).__glyphsDrawn = drawn;
    // Both kinds of 2D context draw text the same way; deck may use either.
    const scope = globalThis as unknown as Record<string, { prototype: CanvasRenderingContext2D } | undefined>;
    const kinds = [scope.CanvasRenderingContext2D, scope.OffscreenCanvasRenderingContext2D];
    for (const kind of kinds) {
      if (!kind) continue;
      const proto = kind.prototype;
      const fill = proto.fillText;
      proto.fillText = function (this: CanvasRenderingContext2D, text: string, x: number, y: number, maxWidth?: number) {
        // The face asked for first, alone: a later name in the list is
        // a fallback, loaded or not, and says nothing about the face.
        let loaded = false;
        try {
          loaded = document.fonts.check(this.font.replace(/,.*$/, ""), text);
        } catch {
          loaded = false;
        }
        drawn.push(JSON.stringify([this.font, String(text), loaded, Math.round(performance.now())]));
        return maxWidth === undefined ? fill.call(this, text, x, y) : fill.call(this, text, x, y, maxWidth);
      };
    }
  });
}

/** The first family a CSS font list names, unquoted, lower-cased. */
export function firstFamily(list: string): string {
  const first = list.split(",")[0] ?? "";
  return first.trim().replace(/^(["'])(.*)\1$/, "$2").trim().toLowerCase();
}

/** A canvas `font` value read back: its weight and its first family. */
export function parseFont(font: string): { weight: number; size: number; family: string } {
  const match = /^(.*?)(\d+(?:\.\d+)?)px(?:\s*\/\s*\S+)?\s+(.+)$/.exec(font.trim());
  if (!match) return { weight: 400, size: 0, family: "" };
  const words = match[1].trim().split(/\s+/).filter(Boolean);
  let weight = 400;
  for (const word of words) {
    if (word === "bold") weight = 700;
    else if (word === "bolder") weight = 700;
    else if (word === "lighter") weight = 300;
    else if (/^\d{3}$/.test(word)) weight = Number(word);
  }
  return { weight, size: Number(match[2]), family: firstFamily(match[3]) };
}

/** Every glyph the page has drawn into a text atlas so far, in order: a
 * map's text atlases draw at 64 pixels, the page's other canvases (charts,
 * the basemap's own lettering) far smaller. */
export async function drawnGlyphs(page: Page): Promise<DrawnGlyph[]> {
  const raw = await page.evaluate(() => (window as unknown as { __glyphsDrawn?: string[] }).__glyphsDrawn ?? []);
  return raw
    .map((entry) => {
      const [font, text, loaded, at] = JSON.parse(entry) as [string, string, boolean, number];
      return { ...parseFont(font), text, loaded, at };
    })
    .filter((glyph) => glyph.size >= 48);
}

/** Forget what was drawn so far, so the next record is one surface's own. */
export async function forgetGlyphs(page: Page): Promise<void> {
  await page.evaluate(() => {
    const drawn = (window as unknown as { __glyphsDrawn?: string[] }).__glyphsDrawn;
    if (drawn) drawn.length = 0;
  });
}

/** The families the page's root declares for Inter and Archivo, as the
 * labels ask for them: the first name of each list. */
export async function declaredFaces(page: Page): Promise<{ inter: string; archivo: string }> {
  const lists = await page.evaluate(() => {
    const root = getComputedStyle(document.documentElement);
    return { inter: root.getPropertyValue("--font-inter"), archivo: root.getPropertyValue("--font-archivo") };
  });
  return { inter: firstFamily(lists.inter), archivo: firstFamily(lists.archivo) };
}

/** The weights each kind of character was drawn at, per family: letters
 * and digits apart, every glyph drawn with its face loaded or not. */
export function weightsBy(glyphs: DrawnGlyph[], family: string, kind: RegExp) {
  const weights = new Set<number>();
  let fallback = 0;
  for (const glyph of glyphs) {
    if (glyph.family !== family || !kind.test(glyph.text)) continue;
    weights.add(glyph.weight);
    if (!glyph.loaded) fallback += 1;
  }
  return { weights: [...weights].sort((a, b) => a - b), fallback };
}

export const LETTER = /^\p{L}$/u;
export const DIGIT = /^\d$/;

/** How much of one colour an image holds over a flat ground: every pixel
 * read as a mix of the two, its share of the colour summed (an area in
 * pixels, so a heavier face holds more of it), and the pixels drawn in the
 * colour itself. A pixel off the line between the two is something else
 * and counts for nothing. The ground is the image's most common colour
 * unless one is given; a region narrows the read. */
export interface Ink {
  coverage: number;
  solid: number;
  ground: [number, number, number];
}

export async function inkOf(
  page: Page,
  png: Buffer,
  colour: readonly [number, number, number],
  options: { ground?: readonly [number, number, number]; region?: { x0: number; y0: number; x1: number; y1: number } } = {},
): Promise<Ink> {
  return page.evaluate(
    async ({ b64, colour, ground, region }) => {
      const raw = atob(b64);
      const bytes = new Uint8Array(raw.length);
      for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
      const bmp = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
      const c = document.createElement("canvas");
      c.width = bmp.width;
      c.height = bmp.height;
      const ctx = c.getContext("2d");
      if (!ctx) throw new Error("no 2d context");
      ctx.drawImage(bmp, 0, 0);
      const { data } = ctx.getImageData(0, 0, c.width, c.height);
      let g = ground;
      if (!g) {
        const counts = new Map<number, number>();
        for (let i = 0; i < data.length; i += 4) {
          const key = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
          counts.set(key, (counts.get(key) ?? 0) + 1);
        }
        let best = 0;
        let most = -1;
        for (const [key, n] of counts) if (n > most) { most = n; best = key; }
        g = [(best >> 16) & 255, (best >> 8) & 255, best & 255];
      }
      const d = [colour[0] - g[0], colour[1] - g[1], colour[2] - g[2]];
      const span = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
      const share = (i: number) => {
        const p = [data[i] - g![0], data[i + 1] - g![1], data[i + 2] - g![2]];
        const t = Math.max(0, Math.min(1, (p[0] * d[0] + p[1] * d[1] + p[2] * d[2]) / span));
        const off = Math.hypot(p[0] - t * d[0], p[1] - t * d[1], p[2] - t * d[2]);
        return { t, off };
      };
      // Without a region, the read is narrowed to where the colour itself is
      // drawn: the box of its strongest pixels, trimmed of strays and padded by
      // its edge, so nothing else on the page that leans its way counts.
      let r = region;
      if (!r) {
        const xs: number[] = [];
        const ys: number[] = [];
        for (let y = 0; y < c.height; y += 1) {
          for (let x = 0; x < c.width; x += 1) {
            const { t, off } = share((y * c.width + x) * 4);
            if (t > 0.6 && off <= 16) { xs.push(x); ys.push(y); }
          }
        }
        if (xs.length === 0) return { coverage: 0, solid: 0, ground: g as [number, number, number] };
        xs.sort((a, b) => a - b);
        ys.sort((a, b) => a - b);
        const at = (v: number[], q: number) => v[Math.min(v.length - 1, Math.floor(q * v.length))];
        const pad = 8;
        r = { x0: at(xs, 0.01) - pad, y0: at(ys, 0.01) - pad, x1: at(xs, 0.99) + pad + 1, y1: at(ys, 0.99) + pad + 1 };
      }
      let coverage = 0;
      let solid = 0;
      for (let y = Math.max(0, r.y0); y < Math.min(c.height, r.y1); y += 1) {
        for (let x = Math.max(0, r.x0); x < Math.min(c.width, r.x1); x += 1) {
          const { t, off } = share((y * c.width + x) * 4);
          if (off > 24) continue;
          coverage += t;
          if (t > 0.9) solid += 1;
        }
      }
      return { coverage, solid, ground: g as [number, number, number] };
    },
    { b64: png.toString("base64"), colour: [...colour], ground: options.ground ? [...options.ground] : null, region: options.region ?? null },
  );
}

/** How many pixels of an image sit within a tolerance of a colour. */
export async function pixelsNear(
  page: Page,
  png: Buffer,
  colour: readonly [number, number, number],
  tolerance = 10,
): Promise<number> {
  return page.evaluate(
    async ({ b64, colour, tolerance }) => {
      const raw = atob(b64);
      const bytes = new Uint8Array(raw.length);
      for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
      const bmp = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
      const c = document.createElement("canvas");
      c.width = bmp.width;
      c.height = bmp.height;
      const ctx = c.getContext("2d");
      if (!ctx) throw new Error("no 2d context");
      ctx.drawImage(bmp, 0, 0);
      const { data } = ctx.getImageData(0, 0, c.width, c.height);
      let n = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (
          Math.abs(data[i] - colour[0]) <= tolerance &&
          Math.abs(data[i + 1] - colour[1]) <= tolerance &&
          Math.abs(data[i + 2] - colour[2]) <= tolerance
        ) n += 1;
      }
      return n;
    },
    { b64: png.toString("base64"), colour: [...colour], tolerance },
  );
}

/** A server image as the browser fetches it: POST a JSON body, answer the
 * PNG's bytes (or the error's text). */
export async function postForPng(
  page: Page,
  url: string,
  body: unknown,
): Promise<{ status: number; text: string; png: Buffer | null }> {
  const result = await page.evaluate(
    async ({ url, body }) => {
      const response = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (!response.ok) return { status: response.status, text: new TextDecoder().decode(bytes), b64: null };
      let binary = "";
      for (const byte of bytes) binary += String.fromCharCode(byte);
      return { status: response.status, text: "", b64: btoa(binary) };
    },
    { url, body },
  );
  return { status: result.status, text: result.text, png: result.b64 ? Buffer.from(result.b64, "base64") : null };
}

export type RGB = readonly [number, number, number];

/** The two recipes, as the label draws them. */
export const RECIPES = {
  light: { text: [36, 50, 48] as RGB, halo: [255, 255, 255] as RGB },
  dark: { text: [233, 236, 243] as RGB, halo: [11, 14, 20] as RGB },
};
/** The district under the label: a middle tone, so a white halo and a
 * near-black one each show against it. */
export const DISTRICT: RGB = [150, 110, 80];

const near = (a: readonly number[], b: RGB, tolerance: number) => a.every((v, i) => Math.abs(v - b[i]) <= tolerance);

/** What the pixels around the label hold: each recipe's text and halo,
 * and the ground the map drew away from it. */
export interface Paint { light: { text: number; halo: number }; dark: { text: number; halo: number }; ground: [number, number, number]; district: number }

export async function paintOf(page: Page, png: Buffer): Promise<Paint> {
  return page.evaluate(
    async ({ b64, recipes, district }) => {
      const raw = atob(b64);
      const bytes = new Uint8Array(raw.length);
      for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
      const bmp = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
      const c = document.createElement("canvas");
      c.width = bmp.width;
      c.height = bmp.height;
      const ctx = c.getContext("2d")!;
      ctx.drawImage(bmp, 0, 0);
      const { data } = ctx.getImageData(0, 0, c.width, c.height);
      const close = (i: number, t: number[], tol: number) =>
        Math.abs(data[i] - t[0]) <= tol && Math.abs(data[i + 1] - t[1]) <= tol && Math.abs(data[i + 2] - t[2]) <= tol;
      const found = { light: { text: 0, halo: 0 }, dark: { text: 0, halo: 0 }, district: 0 };
      // The label stands at the middle of its district, the one fill drawn:
      // wherever the camera puts it, the district's box finds it.
      const xs: number[] = [];
      const ys: number[] = [];
      for (let y = 0; y < c.height; y += 2) {
        for (let x = 0; x < c.width; x += 2) {
          if (close((y * c.width + x) * 4, district, 2)) { xs.push(x); ys.push(y); }
        }
      }
      if (xs.length === 0) return { ...found, ground: [0, 0, 0] as [number, number, number] };
      xs.sort((a, b) => a - b);
      ys.sort((a, b) => a - b);
      const q = (v: number[], f: number) => v[Math.min(v.length - 1, Math.floor(f * v.length))];
      const box = { x0: q(xs, 0.01), x1: q(xs, 0.99), y0: q(ys, 0.01), y1: q(ys, 0.99) };
      const cx = (box.x0 + box.x1) / 2;
      const cy = (box.y0 + box.y1) / 2;
      for (let y = Math.max(1, Math.floor(cy - 60)); y < Math.min(c.height - 1, cy + 60); y += 1) {
        for (let x = Math.max(1, Math.floor(cx - 170)); x < Math.min(c.width - 1, cx + 170); x += 1) {
          const i = (y * c.width + x) * 4;
          for (const tone of ["light", "dark"] as const) {
            // Text counts only inside a stroke: the pixel and its four
            // neighbours all in the colour. An edge blending a halo into
            // the ground can pass through either text colour, a pixel wide.
            const t = recipes[tone].text;
            if (close(i, t, 8) && close(i - 4, t, 8) && close(i + 4, t, 8) && close(i - c.width * 4, t, 8) && close(i + c.width * 4, t, 8)) found[tone].text += 1;
            // The halo: a pixel on the line from the district to the halo's
            // colour, at least a fifth of the way along.
            const h = recipes[tone].halo;
            const d = [h[0] - district[0], h[1] - district[1], h[2] - district[2]];
            const p = [data[i] - district[0], data[i + 1] - district[1], data[i + 2] - district[2]];
            const along = (p[0] * d[0] + p[1] * d[1] + p[2] * d[2]) / (d[0] * d[0] + d[1] * d[1] + d[2] * d[2]);
            const off = Math.hypot(p[0] - along * d[0], p[1] - along * d[1], p[2] - along * d[2]);
            if (along >= 0.2 && along <= 1.05 && off <= 10) found[tone].halo += 1;
          }
          if (close(i, district, 6)) found.district += 1;
        }
      }
      // The ground: the most common colour of a band just outside the
      // district, which is the basemap and nothing else.
      const counts = new Map<number, number>();
      for (let y = Math.max(0, box.y0 - 50); y < Math.min(c.height, box.y1 + 50); y += 2) {
        for (let x = Math.max(0, box.x0 - 50); x < Math.min(c.width, box.x1 + 50); x += 2) {
          if (x >= box.x0 - 6 && x <= box.x1 + 6 && y >= box.y0 - 6 && y <= box.y1 + 6) continue;
          const i = (y * c.width + x) * 4;
          const key = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
          counts.set(key, (counts.get(key) ?? 0) + 1);
        }
      }
      let best = 0;
      let most = -1;
      for (const [key, n] of counts) if (n > most) { most = n; best = key; }
      return { ...found, ground: [(best >> 16) & 255, (best >> 8) & 255, best & 255] as [number, number, number] };
    },
    {
      b64: png.toString("base64"),
      recipes: {
        light: { text: [...RECIPES.light.text], halo: [...RECIPES.light.halo] },
        dark: { text: [...RECIPES.dark.text], halo: [...RECIPES.dark.halo] },
      },
      district: [...DISTRICT],
    },
  );
}

export const describePaint = (p: Paint) =>
  `light text ${p.light.text}, light halo ${p.light.halo}, dark text ${p.dark.text}, dark halo ${p.dark.halo}, ground ${p.ground.join(",")}, district ${p.district}`;

/** The label drawn in a tone's recipe and not the other's, over the
 * district, on the ground expected. */
export function holds(p: Paint, tone: "light" | "dark", ground?: RGB): boolean {
  const other = tone === "light" ? "dark" : "light";
  return p[tone].text > 60 && p[tone].halo > 200 && p[other].text === 0 && p[other].halo < 20 && p.district > 500
    && (ground === undefined || near(p.ground, ground, 6));
}

/** The built-in styles' flat grounds, the picture fixture's colours. */
export const GROUNDS = {
  dark: { path: "/styles/dark", rgb: [26, 42, 58] as RGB },
  light: { path: "/styles/positron", rgb: [240, 230, 200] as RGB },
  streets: { path: "/styles/liberty", rgb: [200, 224, 240] as RGB },
};

export const hex = (c: RGB) => `#${c.map((v) => v.toString(16).padStart(2, "0")).join("")}`;

/** Answer the built-in styles as flat grounds, all but those named. */
export async function stubStyles(context: BrowserContext, failing: (keyof typeof GROUNDS)[] = []) {
  await routeHouse(context);
  await context.route("https://tiles.openfreemap.org/**", async (route) => {
    const { pathname } = new URL(route.request().url());
    const entry = Object.entries(GROUNDS).find(([, g]) => g.path === pathname);
    if (!entry || failing.includes(entry[0] as keyof typeof GROUNDS)) return route.abort();
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ version: 8, sources: {}, layers: [{ id: "ground", type: "background", paint: { "background-color": hex(entry[1].rgb) } }] }),
    });
  });
}

/** The map's own drawing surface, as the page shows it. */
export const deckShot = (page: Page) => page.locator("canvas#deckgl-overlay").first().screenshot();

/** One label's halo, read across its stem: the label is a single upright
 * stroke ("I"), and each row through the middle of the stroke crosses the
 * ground, the halo, the stroke, the halo and the ground again. */
export interface HaloRead {
  /** The stroke's centre, from its ink's coverage, in image pixels. */
  x: number;
  y: number;
  /** The halo's width on one side of the stroke, in pixels: the halo
   * colour's share of every pixel of a row, summed, halved, averaged over
   * the rows read. */
  halo: number;
  /** The stroke's width, the text colour's share summed the same way. */
  text: number;
  /** The label's whole width across the stroke, text and halo together:
   * the reach of its outer edge from one side to the other. */
  ink: number;
  rows: number;
  /** Pixels of the rows read that are no mix of the three colours. */
  off: number;
  /** Which row of labels, counted from the top. */
  band: number;
}

/**
 * Every single-stroke label drawn over a flat district, with its halo's
 * width in pixels. Each pixel is read as a mix of three known colours,
 * the district, the halo and the text, solved for the halo's and the
 * text's shares; a pixel that is no such mix counts as off and adds
 * nothing. A share summed across a row is a drawn width, whatever the
 * soft edges: deck smooths both edges of the halo symmetrically, so a
 * band's summed share is the distance between its two half-way points.
 *
 * At one device pixel per CSS pixel, a 12 px label's halo edge is softened
 * over less than half a pixel, so one label's read depends on where its
 * edges fall between pixel centres; the specs place many labels at evenly
 * spread fractions of a pixel and average them. Labels are found by their
 * ink (text and halo together) in bands of rows, then in runs of columns.
 */
export async function halosOf(
  page: Page,
  png: Buffer,
  colours: { text: RGB; halo: RGB; ground: RGB },
): Promise<{ labels: HaloRead[]; district: number }> {
  return page.evaluate(
    async ({ b64, t, h, g }) => {
      const raw = atob(b64);
      const bytes = new Uint8Array(raw.length);
      for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
      const bmp = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
      const c = document.createElement("canvas");
      c.width = bmp.width;
      c.height = bmp.height;
      const ctx = c.getContext("2d")!;
      ctx.drawImage(bmp, 0, 0);
      const { data } = ctx.getImageData(0, 0, c.width, c.height);
      const W = c.width;
      const H = c.height;
      // pixel = ground + a (text - ground) + b (halo - ground), by least squares.
      const u = [t[0] - g[0], t[1] - g[1], t[2] - g[2]];
      const v = [h[0] - g[0], h[1] - g[1], h[2] - g[2]];
      const dot = (p: number[], q: number[]) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
      const uu = dot(u, u);
      const uv = dot(u, v);
      const vv = dot(v, v);
      const det = uu * vv - uv * uv;
      const A = new Float32Array(W * H);
      const B = new Float32Array(W * H);
      const off = new Uint8Array(W * H);
      // How many pixels of each row are the district's own.
      const own = new Uint8Array(W * H);
      const perRow = new Uint32Array(H);
      let district = 0;
      for (let y = 0; y < H; y += 1) {
        for (let x = 0; x < W; x += 1) {
          const k = y * W + x;
          const q = [data[k * 4] - g[0], data[k * 4 + 1] - g[1], data[k * 4 + 2] - g[2]];
          const qu = dot(q, u);
          const qv = dot(q, v);
          const a = (vv * qu - uv * qv) / det;
          const b = (uu * qv - uv * qu) / det;
          const res = Math.hypot(q[0] - a * u[0] - b * v[0], q[1] - a * u[1] - b * v[1], q[2] - a * u[2] - b * v[2]);
          if (res > 12 || a < -0.05 || b < -0.05 || a + b > 1.05) {
            off[k] = 1;
            continue;
          }
          A[k] = Math.max(0, Math.min(1, a));
          B[k] = Math.max(0, Math.min(1, b));
          if (Math.abs(q[0]) <= 3 && Math.abs(q[1]) <= 3 && Math.abs(q[2]) <= 3) {
            own[k] = 1;
            perRow[y] += 1;
            district += 1;
          }
        }
      }
      if (district === 0) return { labels: [], district: 0 };
      // The district: the longest run of rows at least half of whose pixels
      // are its colour, then, inside those rows, the longest run of columns
      // at least a quarter of whose pixels are (the labels cover the rest).
      // A swatch of its colour elsewhere on the page is too small, or in
      // other rows. Less the two pixels of its soft edge.
      const span = (counts: Uint32Array, share: number) => {
        const most = counts.reduce((m, v) => Math.max(m, v), 0);
        let best: [number, number] = [0, -1];
        let start = -1;
        for (let i = 0; i <= counts.length; i += 1) {
          if (i < counts.length && counts[i] >= most * share) {
            if (start < 0) start = i;
          } else if (start >= 0) {
            if (i - 1 - start > best[1] - best[0]) best = [start, i - 1];
            start = -1;
          }
        }
        return [best[0] + 2, best[1] - 2];
      };
      const [by0Box, by1Box] = span(perRow, 1 / 2);
      const perColumn = new Uint32Array(W);
      for (let y = by0Box; y <= by1Box; y += 1) for (let x = 0; x < W; x += 1) perColumn[x] += own[y * W + x];
      const [bx0, bx1] = span(perColumn, 1 / 4);
      const box = { x0: bx0, x1: bx1, y0: by0Box, y1: by1Box };
      const ink = (x: number, y: number) => {
        const k = y * W + x;
        return off[k] ? 0 : A[k] + B[k];
      };
      // A pixel holds a label when a fifth of it is ink: a thin stroke with
      // no halo can fall across two pixels, each well under half covered.
      const FOUND = 0.2;
      // Runs of indices where a test holds, closed by `gap` misses in a row.
      const runs = (from: number, to: number, has: (i: number) => boolean, gap: number) => {
        const found: [number, number][] = [];
        let start = -1;
        let last = -1;
        for (let i = from; i <= to; i += 1) {
          if (!has(i)) continue;
          if (start >= 0 && i - last > gap) {
            found.push([start, last]);
            start = -1;
          }
          if (start < 0) start = i;
          last = i;
        }
        if (start >= 0) found.push([start, last]);
        return found;
      };
      const labels: {
        x: number; y: number; halo: number; text: number; ink: number; rows: number; off: number; band: number;
      }[] = [];
      const bands = runs(box.y0, box.y1, (y) => {
        for (let x = box.x0; x <= box.x1; x += 1) if (ink(x, y) > FOUND) return true;
        return false;
      }, 3);
      for (const [band, [by0, by1]] of bands.entries()) {
        const columns = runs(box.x0, box.x1, (x) => {
          for (let y = by0; y <= by1; y += 1) if (ink(x, y) > FOUND) return true;
          return false;
        }, 3);
        for (const [x0, x1] of columns) {
          const rowsWithInk = runs(by0, by1, (y) => {
            for (let x = x0; x <= x1; x += 1) if (ink(x, y) > FOUND) return true;
            return false;
          }, 1);
          const [ly0, ly1] = rowsWithInk.reduce((m, r) => (r[1] - r[0] > m[1] - m[0] ? r : m));
          const tall = ly1 - ly0 + 1;
          // The middle of the ink's height lies inside the stroke for any
          // halo up to half the stroke's height: rows clear of its ends.
          let r0 = Math.ceil(ly0 + 0.3 * tall);
          let r1 = Math.floor(ly1 - 0.3 * tall);
          if (r1 < r0) r0 = r1 = Math.round((ly0 + ly1) / 2);
          let halo = 0;
          let text = 0;
          let cx = 0;
          let offs = 0;
          // The stroke's centre is read from the ink, text and halo together:
          // symmetric about the stroke, and wide enough that the pixel grid
          // pulls it less than the stroke alone.
          for (let y = r0; y <= r1; y += 1) {
            for (let x = Math.max(0, x0 - 3); x <= Math.min(W - 1, x1 + 3); x += 1) {
              const k = y * W + x;
              if (off[k]) {
                offs += 1;
                continue;
              }
              halo += B[k];
              text += A[k];
              cx += (A[k] + B[k]) * x;
            }
          }
          const rows = r1 - r0 + 1;
          labels.push({ x: text + halo > 0 ? cx / (text + halo) + 0.5 : (x0 + x1 + 1) / 2, y: (ly0 + ly1 + 1) / 2, halo: halo / rows / 2, text: text / rows, ink: (text + halo) / rows, rows, off: offs, band });
        }
      }
      return { labels, district };
    },
    { b64: png.toString("base64"), t: [...colours.text], h: [...colours.halo], g: [...colours.ground] },
  );
}

/** The labels' halo widths summed up, and the spacing of each row of
 * labels, fitted over the whole row: one stroke's centre, read from its
 * pixels, is pulled toward a pixel centre, but the row's spacing says
 * where the camera put the labels, and so at which fractions of a pixel
 * they stand. */
export function haloSummary(read: { labels: HaloRead[] }) {
  const halos = read.labels.map((l) => l.halo);
  const n = halos.length;
  const mean = n ? halos.reduce((s, v) => s + v, 0) / n : NaN;
  const spacing: number[] = [];
  for (const band of new Set(read.labels.map((l) => l.band))) {
    const xs = read.labels.filter((l) => l.band === band).map((l) => l.x).sort((p, q) => p - q);
    const m = xs.length;
    if (m < 2) {
      spacing.push(NaN);
      continue;
    }
    const kMean = (m - 1) / 2;
    const xMean = xs.reduce((s, v) => s + v, 0) / m;
    let num = 0;
    let den = 0;
    xs.forEach((x, k) => {
      num += (k - kMean) * (x - xMean);
      den += (k - kMean) ** 2;
    });
    spacing.push(num / den);
  }
  return {
    n,
    mean,
    min: n ? Math.min(...halos) : NaN,
    max: n ? Math.max(...halos) : NaN,
    text: n ? read.labels.reduce((s, l) => s + l.text, 0) / n : NaN,
    ink: n ? read.labels.reduce((s, l) => s + l.ink, 0) / n : NaN,
    off: read.labels.reduce((s, l) => s + l.off, 0),
    spacing,
  };
}

export const describeHalos = (s: ReturnType<typeof haloSummary>) =>
  `${s.n} labels, halo ${s.mean.toFixed(3)} px (${s.min.toFixed(2)} to ${s.max.toFixed(2)}), stroke ${s.text.toFixed(2)} px, ` +
  `rows spaced ${s.spacing.map((v) => v.toFixed(3)).join(" and ")} px, ${s.off} pixels off the three colours`;
