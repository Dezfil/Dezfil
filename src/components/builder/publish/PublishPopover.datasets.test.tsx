import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { MapWithLayers } from "@/lib/metadata/maps";
import { installDomHost, type HostElement } from "../../testing/dom-host";
import { PublishPopover } from "./PublishPopover";

/**
 * Before a map is published, and while it is, the popover names the datasets
 * it reads. A map can hold a layer somebody else wrote, so its author
 * need not have chosen them. It also says whose eyes the fields are for,
 * and when it cannot tell which. The map's reads are fakes.
 */
vi.mock("@/components/theme", () => ({ useTheme: () => ({ theme: "light" }) }));

let datasets: string[] | null, cut: boolean;
let host: ReturnType<typeof installDomHost>;
let root: ReturnType<typeof createRoot>;
let container: HostElement;

beforeEach(() => {
  datasets = []; cut = false;
  vi.stubGlobal("fetch", vi.fn(async (input: string) => {
    if (input === "/api/maps/m/dependencies" && datasets) return Response.json({ datasets: datasets.map((qualifiedName) => ({ qualifiedName })) });
    if (input === "/api/maps/m/published-fields" && cut) throw new TypeError("Failed to fetch");
    if (input === "/api/maps/m/published-fields") return Response.json({ layers: [] });
    if (input === "/api/maps/m/publish") {
      return Response.json({ token: "t", publishedAt: "2026-10-01T00:00:00Z", theme: "light", viewerControls: { tilt: true, fit: true, tooltips: true, tooltipButton: true, basemap: true, coords: false } });
    }
    return Response.json({ error: { code: "dependencies_unresolved", message: "The layer could not be analyzed." } }, { status: 422 });
  }));
  host = installDomHost();
  Object.assign(host.window, { location: { origin: "https://maps.example.test" } });
  container = host.document.createElement("div");
  host.document.body.appendChild(container);
  root = createRoot(container as unknown as Element);
});
afterEach(() => {
  act(() => root.unmount());
  host.uninstall();
  vi.unstubAllGlobals();
});

async function open(published: boolean) {
  const map = { id: "m", name: "Wells", layers: [], updatedAt: "2026-10-08T00:00:00Z", publishToken: published ? "t" : null,
    publishedAt: published ? "2026-10-01T00:00:00Z" : null, published } as unknown as MapWithLayers;
  await act(async () => root.render(<PublishPopover map={map} onChange={() => {}} />));
  for (let i = 0; i < 4; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
}
const notes = () => container.querySelectorAll("p").map((p) => p.textContent).filter((text) => /\breads? the table|tables this map reads/.test(text));

for (const published of [false, true]) {
  it(`names the datasets a map ${published ? "reads" : "will read"} for its readers, another owner's with that owner's name`, async () => {
    datasets = ["clinics", "roads", "vera.wells"];
    await open(published);
    expect(notes()).toEqual(["This map reads the tables clinics, roads and vera.wells."]);
  });
}

it("names one dataset, and says nothing of a map that reads none", async () => {
  datasets = ["roads"];
  await open(false);
  expect(notes()).toEqual(["This map reads the table roads."]);
  datasets = [];
  act(() => root.unmount());
  root = createRoot(container as unknown as Element);
  await open(false);
  expect(notes()).toEqual([]);
});

it("says so when the datasets cannot be listed", async () => {
  datasets = null;
  await open(false);
  expect(notes()).toEqual(["The tables this map reads couldn't be listed."]);
});

it.each([
  [true, "Fields readers can see", "The fields readers can see couldn’t be loaded."],
  [false, "Fields readers will see", "The fields readers will see couldn’t be loaded."],
])("says so when the connection breaks before the fields are there, published %s", async (published, heading, sentence) => {
  cut = true;
  await open(published);
  const row = container.querySelectorAll("button").find((button) => button.textContent === heading)!;
  await act(async () => row.click());
  expect(container.textContent).toContain(sentence);
});
