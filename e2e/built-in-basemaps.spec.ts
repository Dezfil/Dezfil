// Where the built-in basemaps come from, watched in a browser. Each journey
// starts its own servers of this checkout's build, one for each deployment
// it proves, over a scratch data folder: build first, name a scratch folder
// in DEZFIL_DATA_DIR and run
//   npm run e2e:basemaps
// Every request of the browser is recorded, and none leaves the machine: a
// stub host on loopback stands in for an operator's own map server, and the
// default host's name is answered in the browser itself.
import { expect, test } from "@playwright/test";
import path from "node:path";
import { DEFAULT_HOST, scratchFolder, seedMap, seedPeople, startInstance, type BuiltInstance } from "../test-support/basemap-instance";
import { watched } from "./basemap-watch";

const scratch: { remove(): Promise<void> }[] = [];
const servers: BuiltInstance[] = [];
test.afterEach(async () => {
  for (const server of servers.splice(0)) await server.stop();
  for (const folder of scratch.splice(0)) await folder.remove();
});

async function dataFolder(name: string): Promise<string> {
  const made = await scratchFolder(name);
  scratch.push(made);
  return path.join(made.folder, "data");
}
async function serve(data: string, environment: Record<string, string> = {}): Promise<BuiltInstance> {
  const server = await startInstance({ data, environment });
  servers.push(server);
  return server;
}

const DEFAULT_DARK = `https://${DEFAULT_HOST}/styles/dark`;

test("with no variable set, a map on Dark loads its style from the default host, for its owner and for a viewer", async ({ browser }) => {
  const instance = await serve(await dataFolder("unset"));
  const people = await seedPeople(instance.base);
  const map = await seedMap(people, "On Dark", { basemap: "dark" });
  for (const person of [people.owner, people.viewer]) {
    const { context, page, watch } = await watched(browser, instance, person);
    const style = page.waitForRequest(DEFAULT_DARK);
    await page.goto(`/maps/${map}`);
    await style;
    await expect(page.locator(`[data-painted-basemap="${DEFAULT_DARK}"]`)).toBeVisible();
    expect(watch.outside()).toEqual([DEFAULT_DARK]);
    await context.close();
  }
  // The server itself asked the default host for nothing.
  expect(instance.names()).not.toContain(DEFAULT_HOST);
});
