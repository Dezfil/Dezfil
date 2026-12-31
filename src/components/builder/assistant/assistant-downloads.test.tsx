import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { installDomHost } from "../../testing/dom-host";
import { DownloadDoor, downloadFor } from "./assistant-downloads";

/** A map's picture the assistant offers is saved under the name its answer carries. */
let host: ReturnType<typeof installDomHost>, root: ReturnType<typeof createRoot>;
beforeEach(() => {
  host = installDomHost();
  root = createRoot(host.document.body.appendChild(host.document.createElement("div")) as unknown as Element);
});
afterEach(() => { act(() => root.unmount()); host.uninstall(); vi.unstubAllGlobals(); });

it.each([
  ["attachment; filename=\"Ubung.png\"; filename*=UTF-8''%C3%9Cbung.png", "Übung.png"],
  [null, "map.png"],
])("saves the picture as its header names it (%s)", async (disposition, saved) => {
  vi.stubGlobal("fetch", async () => new Response("png", { headers: disposition ? { "content-disposition": disposition } : {} }));
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:x", revokeObjectURL: () => {} }));
  const create = host.document.createElement.bind(host.document);
  const links: { download?: string }[] = [];
  host.document.createElement = (tag: string) => { const made = create(tag); if (tag === "a") links.push(made as { download?: string }); return made; };
  const door = downloadFor("export_map_image", { id: "m1", definition: {} })!;
  await act(async () => root.render(<DownloadDoor door={door} layerDataDownloads={{ active: () => false, start: () => true }} />));
  await act(async () => { host.document.querySelector("button")!.click(); await new Promise((r) => setTimeout(r, 0)); });
  expect(links.map((link) => link.download)).toEqual([saved]);
});
