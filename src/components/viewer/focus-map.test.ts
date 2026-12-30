import { afterEach, beforeEach, expect, it } from "vitest";
import { installDomHost } from "../testing/dom-host";
import { focusMap } from "./focus-map";

let host: ReturnType<typeof installDomHost>;
beforeEach(() => { host = installDomHost(); });
afterEach(() => host.uninstall());

it("lands on the map, else on its name, and nowhere without a page", () => {
  const page = host.document.body, name = page.appendChild(host.document.createElement("h1"));
  focusMap(null);
  expect(host.document.activeElement).toBeNull();
  focusMap(page as unknown as HTMLElement);
  expect(host.document.activeElement).toBe(name);
  const map = page.appendChild(host.document.createElement("canvas"));
  map.className = "maplibregl-canvas";
  focusMap(page as unknown as HTMLElement);
  expect(host.document.activeElement).toBe(map);
});
