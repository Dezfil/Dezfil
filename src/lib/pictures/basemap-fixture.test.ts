import { expect, it } from "vitest";
import { BUILT_IN_GROUNDS, closedPictureAddress, pictureBasemap, STUB_CREDIT, type BuiltInName } from "../../../test-support/picture-basemap";

it("the unreachable-address fixture really refuses a socket", async () => {
  const closed = await closedPictureAddress();
  await expect(closed.assertClosed()).resolves.toBeUndefined();
});

it("the abandoned-request fixture serves its style but never answers the held tile", async () => {
  const fixture = await pictureBasemap();
  const controller = new AbortController();
  try {
    const style = await (await fetch(`${fixture.origin}/stall.json`)).json();
    expect(style.sources.land.tiles).toEqual([`${fixture.origin}/stall/{z}/{x}/{y}.png`]);
    let answered = false;
    const request = fetch(`${fixture.origin}/stall/10/550/512.png`, { signal: controller.signal }).then(() => { answered = true; }, () => {});
    await expect.poll(() => fixture.traffic().held).toBe(1);
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(answered).toBe(false);
    controller.abort(); await request;
    await expect.poll(() => fixture.traffic().closed).toBe(1);
  } finally { controller.abort(); await fixture.close(); }
});

it("the held-tile fixture answers its tiles after the wait it names, or never, and records each request's times", async () => {
  const fixture = await pictureBasemap();
  const controller = new AbortController();
  try {
    const style = await (await fetch(`${fixture.origin}/hold.json?ms=300&w=13.4&s=0&e=13.41&n=0.01`)).json();
    expect(style.sources.held).toEqual({ type: "raster", tileSize: 512, bounds: [13.4, 0, 13.41, 0.01], tiles: [`${fixture.origin}/hold/300/{z}/{x}/{y}.png`] });
    const asked = Date.now();
    const tile = await fetch(`${fixture.origin}/hold/300/10/550/512.png`);
    expect(tile.headers.get("content-type")).toBe("image/png");
    expect(Date.now() - asked).toBeGreaterThanOrEqual(290);
    const never = fetch(`${fixture.origin}/hold/never/10/550/512.png`, { signal: controller.signal }).catch(() => undefined);
    await expect.poll(() => fixture.requests().filter(r => r.path.startsWith("/hold/never/")).length).toBe(1);
    await new Promise(resolve => setTimeout(resolve, 50));
    controller.abort(); await never;
    await expect.poll(() => fixture.requests().find(r => r.path.startsWith("/hold/never/"))?.closed).toBeDefined();
    const [styleRead, heldRead, neverRead] = fixture.requests();
    expect(styleRead.answered).toBeDefined();
    expect(heldRead.answered! - heldRead.started).toBeGreaterThanOrEqual(290);
    expect(heldRead.closed).toBeUndefined();
    expect(neverRead.answered).toBeUndefined();
  } finally { controller.abort(); await fixture.close(); }
});

it("the built-in styles' fixture serves the three names, each naming its own tiles, fonts and icons, and lists what was asked", async () => {
  const fixture = await pictureBasemap();
  const read = (url: string) => fetch(url).then(async (answer) => ({ status: answer.status, type: answer.headers.get("content-type"), origins: answer.headers.get("access-control-allow-origin"), text: await answer.text() }));
  try {
    for (const name of Object.keys(BUILT_IN_GROUNDS) as BuiltInName[]) {
      const answer = await read(`${fixture.origin}/styles/${name}`);
      expect(answer).toMatchObject({ status: 200, type: "application/json", origins: "*" });
      const style = JSON.parse(answer.text);
      expect(style.layers[0].paint["background-color"]).toBe(`rgb(${BUILT_IN_GROUNDS[name].join(",")})`);
      const tiles = JSON.parse((await read(style.sources.openmaptiles.url)).text);
      expect(tiles.attribution).toBe(STUB_CREDIT);
      const named = [tiles.tiles[0].replace("{z}/{x}/{y}", "3/4/2"), style.glyphs.replace("{fontstack}", "Stub Sans").replace("{range}", "0-255"), `${style.sprite}.json`, `${style.sprite}@2x.png`];
      for (const url of named) {
        expect(new URL(url).origin).toBe(fixture.origin);
        expect((await read(url)).status, url).toBe(200);
      }
    }
    expect(fixture.traffic().styles).toBe(3);
    expect(fixture.requests().map((request) => request.path)).toEqual((Object.keys(BUILT_IN_GROUNDS)).flatMap((name) => [
      `/styles/${name}`, `/planet/${name}`, `/planet/${name}/3/4/2.pbf`, "/fonts/Stub%20Sans/0-255.pbf", `/sprites/${name}/sprite.json`, `/sprites/${name}/sprite@2x.png`]));
    expect((await read(`${fixture.origin}/styles/terrain`)).status).toBe(404);
  } finally { await fixture.close(); }
});

it("a built-in style the fixture is told to lack is not found, the others served", async () => {
  const fixture = await pictureBasemap({ missing: ["liberty"] });
  try {
    expect((await fetch(`${fixture.origin}/styles/liberty`)).status).toBe(404);
    expect((await fetch(`${fixture.origin}/styles/dark`)).status).toBe(200);
  } finally { await fixture.close(); }
});

it("a host that stands in for another names that one, draws grounds of its own, and answers a style after its delay", async () => {
  const fixture = await pictureBasemap({ origin: "https://maps.example", grounds: { dark: [1, 2, 3] }, delay: 200 });
  try {
    const asked = Date.now();
    const style = await (await fetch(`http://127.0.0.1:${fixture.port}/styles/dark`)).json();
    expect(Date.now() - asked).toBeGreaterThanOrEqual(190);
    expect(style.layers[0].paint["background-color"]).toBe("rgb(1,2,3)");
    expect([style.sprite, style.glyphs, style.sources.openmaptiles.url].map((url) => new URL(url).origin)).toEqual(Array(3).fill("https://maps.example"));
  } finally { await fixture.close(); }
});
