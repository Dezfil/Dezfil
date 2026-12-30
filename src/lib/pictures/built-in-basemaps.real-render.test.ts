import { afterEach, describe, expect, it } from "vitest";
import path from "node:path";
import { captureBasis } from "../../../scripts/revision-fixtures.mjs";
import { DEFAULT_HOST, defaultHostStandIn, expectAnswer, LAYER_COLOUR, OWNER, scratchFolder, seedMap, seedPeople, signIn, STAND_IN_DARK, startInstance, type BuiltInstance, type Seeded } from "../../../test-support/basemap-instance";
import { BUILT_IN_GROUNDS, pictureBasemap } from "../../../test-support/picture-basemap";
import { colourIn, decodePicture } from "../../../test-support/picture-pixels";
import { UNUSABLE_BUILT_IN_HOSTS } from "../test-support/basemaps";

const browser = process.env.DEZFIL_BASEMAP_HOST_RENDER;
/** What a preview draws a table's shapes in, on a dark ground. */
const TABLE_COLOUR = [69, 197, 143];
/**
 * Which host the server's own pictures are drawn from: a map's card picture,
 * the small map on a table's card, an image export through the API and the
 * look at a map the assistant takes, each made by the server's real renderer for a map on Dark. The renderer is
 * a browser no test can watch, so the watch is on the hosts: a stub stands
 * in for the operator's, and the default host's name leads to a second one
 * on this machine. Each has a Dark of its own colour and lists what was
 * asked of it. The first deployment names no host, and must show the
 * renderer at the default one: without that, a silent stand-in would prove
 * nothing afterwards.
 *
 * The test starts its own servers of this checkout's build, over one
 * scratch folder. Build, then name the renderer's browser:
 * DEZFIL_DATA_DIR=<scratch> DEZFIL_BASEMAP_HOST_RENDER=<path to chrome-headless-shell> \
 *   npm test -- src/lib/pictures/built-in-basemaps.real-render.test.ts --maxWorkers=1
 */
describe.skipIf(!browser)("the host the server's pictures are drawn from", () => {
  const cleanup: (() => Promise<void>)[] = [];
  afterEach(async () => { for (const undo of cleanup.splice(0).reverse()) await undo(); });

  type Api = Seeded["api"];
  interface Row { id: string; pictureState: string; pictureVersion: string | null; thumbnailBasemap: { url: string } | null }
  const listed = async (api: Api, map: string) =>
    (expectAnswer(await api("GET", "/api/maps"), 200, "list the maps") as unknown as Row[]).find((row) => row.id === map)!;
  const cardPicture = async (api: Api, map: string) => {
    const answer = await api("GET", `/api/maps/${map}/thumbnail`, { raw: true }) as unknown as Response;
    expect(answer.status, "the card always has a picture to show").toBe(200);
    return Buffer.from(await answer.arrayBuffer());
  };
  /** Waits for the first picture of a map; a failure shows the server's words. */
  async function drawn(server: BuiltInstance, api: Api, map: string) {
    const deadline = Date.now() + 120_000;
    for (;;) {
      const { pictureState } = await listed(api, map);
      if (pictureState === "current") return;
      if (pictureState === "failed" || Date.now() > deadline) throw new Error(`The card picture reads ${pictureState}.\n${server.output()}`);
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
  /** A picture that stands on `ground` and shows the map's own data. */
  async function expectDrawn(bytes: Uint8Array, ground: readonly number[], what: string) {
    const image = await decodePicture(bytes);
    expect(colourIn(image, ground).count / (image.width * image.height), `${what} stands on rgb(${ground.join(", ")})`).toBeGreaterThan(0.5);
    expect(colourIn(image, LAYER_COLOUR).count, `${what} shows the data`).toBeGreaterThan(40);
  }
  /** A small map of a table for a card in the dark, asked for as a card asks. */
  async function expectTableDrawn(api: Api, table: string, ground: readonly number[]) {
    const deadline = Date.now() + 120_000;
    for (;;) {
      const answer = await api("GET", `/api/tables/${table}/picture?theme=dark&width=544`, { raw: true }) as unknown as Response;
      if (answer.status === 200) {
        expect(answer.headers.get("content-type"), "the table has a picture").toBe("image/webp");
        const image = await decodePicture(new Uint8Array(await answer.arrayBuffer()));
        expect(colourIn(image, ground).count / (image.width * image.height), `the table's picture stands on rgb(${ground.join(", ")})`).toBeGreaterThan(0.5);
        expect(colourIn(image, TABLE_COLOUR).count, "the table's picture shows its points").toBeGreaterThan(20);
        return;
      }
      if (answer.status !== 202 || Date.now() > deadline) throw new Error(`The table's picture answered ${answer.status}.`);
      await new Promise((resolve) => setTimeout(resolve, 1_000));
    }
  }
  /** The two pictures a person asks for: the image export and the look. */
  async function expectAskedFor(api: Api, map: string, ground: readonly number[]) {
    const definition = { viewport: { lng: 0.5, lat: 0.5, zoom: 6, pitch: 0, bearing: 0 }, size: { width: 640, height: 400 }, legend: { visible: false, corner: "bottom-left", size: "s" }, mapScale: 1, widgets: [], title: null, appearance: "light" };
    const exported = await api("POST", `/api/maps/${map}/export/image`, { body: { definition }, raw: true }) as unknown as Response;
    expect(exported.status, exported.ok ? "" : await exported.text()).toBe(200);
    await expectDrawn(new Uint8Array(await exported.arrayBuffer()), ground, "the image export");
    const look = expectAnswer(await api("POST", "/api/maps/look", { body: { mapId: map } }), 200, "look at the map") as unknown as { image: { content_base64: string } };
    await expectDrawn(Buffer.from(look.image.content_base64, "base64"), ground, "the look");
  }
  const styles = (host: { requests(): { path: string; agent: string }[] }) =>
    host.requests().filter((request) => request.path.startsWith("/styles/") && /HeadlessChrome/.test(request.agent)).map((request) => request.path);

  it("is the default one until the operator names another, then that one alone, with the cards drawn again unasked", async () => {
    const scratch = await scratchFolder("render");
    cleanup.push(scratch.remove);
    const standIn = await defaultHostStandIn(scratch.folder, browser!);
    cleanup.push(standIn.close);
    // A slow answer leaves time to see the old picture still served.
    const stub = await pictureBasemap({ delay: 3000 });
    cleanup.push(stub.close);
    const data = path.join(scratch.folder, "data");
    const serve = async (environment: Record<string, string>) => {
      const server = await startInstance({ data, environment: { ...standIn.environment, ...environment } });
      cleanup.push(server.stop);
      return server;
    };

    const unset = await serve({});
    const people = await seedPeople(unset.base);
    const map = await seedMap(people, "On Dark", { basemap: "dark" });
    await drawn(unset, people.api, map);
    const before = await listed(people.api, map), old = await cardPicture(people.api, map);
    await expectDrawn(old, STAND_IN_DARK, "the card");
    expect(before.thumbnailBasemap?.url).toBe(`https://${DEFAULT_HOST}/styles/dark`);
    await expectAskedFor(people.api, map, STAND_IN_DARK);
    const form = new FormData();
    form.append("file", new File(["name,lon,lat\nnorth,0,1\nsouth,1,0\nwest,0,0\neast,1,1\n"], "harbours.csv", { type: "text/csv" }));
    const table = (expectAnswer(await people.api("POST", "/api/tables", { form }), 201, "upload a table") as unknown as { id: string }).id;
    await expectTableDrawn(people.api, table, STAND_IN_DARK);
    expect(styles(standIn).length, "the renderer is seen at the default host").toBeGreaterThanOrEqual(3);
    expect(new Set(styles(standIn))).toEqual(new Set(["/styles/dark"]));
    await unset.stop();

    const [seen, started] = [standIn.requests().length, Date.now()];
    const named = await serve({ DEZFIL_BUILT_IN_BASEMAPS_URL: stub.origin });
    const { api } = await signIn(named.base, OWNER);
    // Nobody touches the map: the server's own look after a start asks.
    let heldWhileDrawing = 0;
    for (;;) {
      const asked = styles(stub).length > 0;
      // The picture first: a version that has not moved since then is its own.
      const picture = await cardPicture(api, map), row = await listed(api, map);
      if (row.pictureVersion !== before.pictureVersion) break;
      expect(picture.equals(old), "the old picture is served until the new one is saved").toBe(true);
      if (asked) heldWhileDrawing++;
      if (Date.now() - started > 180_000) throw new Error(`The card was not drawn again; it reads ${row.pictureState}.\n${named.output()}`);
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    expect(heldWhileDrawing, "the old picture was seen while the new one was drawn").toBeGreaterThan(0);
    const after = await listed(api, map);
    expect(after.thumbnailBasemap?.url).toBe(`${stub.origin}/styles/dark`);
    await expectDrawn(await cardPicture(api, map), BUILT_IN_GROUNDS.dark, "the card, drawn again");
    await expectAskedFor(api, map, BUILT_IN_GROUNDS.dark);
    await expectTableDrawn(api, table, BUILT_IN_GROUNDS.dark);
    expect(styles(stub).length).toBeGreaterThanOrEqual(3);
    expect(new Set(styles(stub))).toEqual(new Set(["/styles/dark"]));
    expect(standIn.requests().slice(seen), "nothing asked the default host").toEqual([]);
    expect(named.names()).not.toContain(DEFAULT_HOST);
    process.stdout.write(JSON.stringify({ observation: "redrawn-after-a-start", heldWhileDrawing, stylesAsked: { ofTheHost: styles(stub).length, ofTheDefaultHost: 0 } }) + "\n");
    const kept = await cardPicture(api, map), count = stub.requests().length;
    await named.stop();

    // With a value the server cannot use there is no host to ask: a card
    // keeps its picture, and what a person asks for is drawn without one.
    const unusable = await serve({ DEZFIL_BUILT_IN_BASEMAPS_URL: UNUSABLE_BUILT_IN_HOSTS[0][1] });
    const again = await signIn(unusable.base, OWNER);
    await expectAskedFor(again.api, map, [233, 236, 239]);
    expect(expectAnswer(await again.api("GET", `/api/tables/${table}/picture?theme=dark&width=544`), 200, "ask for the table's picture")).toEqual({ state: "none" });
    const basis = captureBasis(expectAnswer(await again.api("GET", `/api/maps/${map}`), 200, "read the map"));
    expectAnswer(await again.api("PATCH", `/api/maps/${map}`, { basis, body: { viewport: { lng: 0.5, lat: 0.5, zoom: 6 } } }), 200, "edit the map");
    await new Promise((resolve) => setTimeout(resolve, 20_000));
    expect((await cardPicture(again.api, map)).equals(kept)).toBe(true);
    expect((await listed(again.api, map)).thumbnailBasemap?.url).toBe(`${stub.origin}/styles/dark`);
    expect(standIn.requests().slice(seen)).toEqual([]);
    expect(stub.requests()).toHaveLength(count);
  }, 600_000);
});
