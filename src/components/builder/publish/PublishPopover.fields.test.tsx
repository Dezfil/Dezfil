import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MapWithLayers } from "@/lib/metadata/maps";
import { installDomHost, type HostElement } from "../../testing/dom-host";
import { DocumentEditorContext } from "../../document-editor-context";
import { DocumentSequence } from "../../document-sequence";
import { PublishPopover } from "./PublishPopover";

/**
 * A field ticked or unticked for a map's readers whose save did not go
 * through: the tick goes back, and why stands under it. An answer that was
 * lost is no refusal, so the server is asked what it has first. The server is
 * a fake that keeps the list it is sent.
 */
vi.mock("@/components/theme", () => ({ useTheme: () => ({ theme: "light" }) }));

const NOT_SAVED = "Couldn't save this change. Is the server reachable?";
const NOT_KNOWN = "The connection was lost. It is not known whether this change was saved.";
const cut = (): never => { throw new TypeError("Failed to fetch"); };
const proxy = () => new Response("<html>", { status: 502 });
const refuse = () => Response.json({ error: { code: "forbidden", message: "Only Lena can change this." } }, { status: 403 });

let list: string[] | null, sent: unknown[], changed: number;
/** What becomes of the next save, and whether it is stored before that. */
let answer: (() => Response) | null, arrives: boolean, unread: boolean;
/** The server answers, but could not read this layer's fields. */
let blind: boolean;
const wells = { id: "m", name: "Wells", layers: [], updatedAt: "2026-10-08T00:00:00Z", publishToken: null, publishedAt: null, published: false } as unknown as MapWithLayers;
let host: ReturnType<typeof installDomHost>;
let root: ReturnType<typeof createRoot>;
let container: HostElement;

beforeEach(async () => {
  list = ["name"]; sent = []; changed = 0; answer = null; arrives = false; unread = false; blind = false;
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    if (input === "/api/layers/l1" && init?.method === "PATCH") {
      const { publishedFields } = JSON.parse(String(init.body)) as { publishedFields: string[] | null };
      sent.push(publishedFields);
      if (!answer || arrives) list = publishedFields;
      return answer ? answer() : Response.json({});
    }
    if (input === "/api/maps/m/published-fields") {
      if (unread) cut();
      if (blind) return Response.json({ layers: [{ layerId: "l1", name: "Stations", error: "The fields could not be read." }] });
      return Response.json({ layers: [{ layerId: "l1", name: "Stations", mode: list ? "list" : "derived", list,
        fields: (list ?? ["name"]).map((name) => ({ name, required: false })), available: ["name", "kind", "opened"] }] });
    }
    if (input === "/api/maps/m/publish/settings") {
      return Response.json({ published: false, theme: null, revision: "s1", viewerControls: { tilt: true, fit: true, tooltips: true, tooltipButton: true, basemap: true, coords: true } });
    }
    return Response.json({ error: { code: "not_found", message: "Not found." } }, { status: 404 });
  }));
  host = installDomHost();
  container = host.document.createElement("div");
  host.document.body.appendChild(container);
  root = createRoot(container as unknown as Element);
  await act(async () => root.render(<PublishPopover map={wells} onChange={() => { changed += 1; }} />));
  await settle();
  await press("Fields readers will see");
  await press("Edit");
});
afterEach(() => {
  act(() => root.unmount());
  host.uninstall();
  vi.unstubAllGlobals();
});

async function settle() {
  for (let i = 0; i < 6; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
}
async function press(name: string) {
  await act(async () => container.querySelectorAll("button").find((button) => (button.getAttribute("aria-label") ?? button.textContent).startsWith(name))!.click());
  await settle();
}
const box = (field: string) => container.querySelectorAll("label").find((label) => label.textContent === field)!.querySelector("input")!;
async function tick(field: string, checked: boolean) {
  const props = Object.entries(box(field)).find(([name]) => name.startsWith("__reactProps$"))![1] as { onChange: (event: unknown) => void };
  await act(async () => props.onChange({ currentTarget: { checked }, target: { checked } }));
  await settle();
}
const ticked = () => ["name", "kind", "opened"].filter((field) => box(field).checked);
const alerts = () => container.querySelectorAll('[role="alert"]').map((alert) => alert.querySelector("p")!.textContent);
/** The note stands between the tick it is about and the next one. */
const under = (field: string, next: string, words: string) => {
  const text = container.textContent, at = text.indexOf(words);
  expect(at).toBeGreaterThan(text.lastIndexOf(field, at));
  expect(text.indexOf(next, text.indexOf(field) + field.length)).toBeGreaterThan(at);
  return text.slice(text.lastIndexOf(field, at) + field.length, at);
};

describe("a tick for a field readers get", () => {
  it("is stored, and says nothing", async () => {
    await tick("kind", true);
    expect([ticked(), sent, alerts(), changed]).toEqual([["name", "kind"], [["name", "kind"]], [], 1]);
  });

  it.each([["the connection breaks", cut], ["something in front of the server gives it up", proxy]])(
    "goes back when %s, and says so under it", async (_, end) => {
      answer = end;
      await tick("kind", true);
      expect([ticked(), alerts()]).toEqual([["name"], [NOT_SAVED]]);
      expect(under("kind", "opened", NOT_SAVED)).toBe("");
      // The next try goes out on what the server has by now, and takes the note away.
      expect(changed).toBe(1);
      answer = null;
      await tick("kind", true);
      expect([ticked(), alerts()]).toEqual([["name", "kind"], []]);
    });

  it("stays when only the answer was lost: the server has it", async () => {
    answer = cut; arrives = true;
    await tick("kind", true);
    expect([ticked(), alerts(), changed]).toEqual([["name", "kind"], [], 1]);
  });

  it("says that nobody knows while the server cannot be asked", async () => {
    answer = cut; unread = true;
    await tick("name", false);
    expect(alerts()).toContain(NOT_KNOWN);
    expect(under("name", "kind", NOT_KNOWN)).toBe("");
  });

  it("says why the server refused it, at the same place, until it is dismissed", async () => {
    answer = refuse;
    await tick("name", false);
    expect([ticked(), alerts(), changed]).toEqual([["name"], ["Only Lena can change this."], 0]);
    expect(under("name", "kind", "Only Lena can change this.")).toBe("");
    await press("Dismiss");
    expect(alerts()).toEqual([]);
  });

  it("keeps saying what was not saved at one tick while another is saved, and each goes on its own", async () => {
    answer = refuse;
    await tick("name", false);
    await tick("opened", true);
    expect(alerts()).toEqual(["Only Lena can change this.", "Only Lena can change this."]);
    answer = null;
    await tick("kind", true);
    expect([ticked(), alerts().length]).toEqual([["name", "kind"], 2]);
    await tick("opened", true);
    expect(alerts()).toEqual(["Only Lena can change this."]);
    expect(under("name", "kind", "Only Lena can change this.")).toBe("");
    await press("Reset to automatic");
    expect(alerts()).toEqual([]);
  });

  it("still says it under the layer when its fields are closed", async () => {
    answer = refuse;
    await tick("kind", true);
    await press("Done");
    expect(alerts()).toEqual(["Only Lena can change this."]);
  });
});

it("is made on the list as it is when its turn comes, where the map was changed before it", async () => {
  const sequence = new DocumentSequence("m");
  sequence.accept({ editRevision: "r1" });
  const editor = { sequence, request: fetch, write: (path: string, make: () => Promise<RequestInit>) => sequence.enqueue(async () => sequence.writeFetch(path, await make())), turn: (work: () => Promise<void>) => sequence.enqueue(work) };
  await act(async () => root.render(<DocumentEditorContext.Provider value={editor}><PublishPopover map={wells} onChange={() => { changed += 1; }} /></DocumentEditorContext.Provider>));
  await settle();
  await press("Fields readers will see");
  await press("Edit");
  list = ["name", "opened"];
  await act(async () => { sequence.accept({ editRevision: "r2" }); });
  await act(async () => root.render(<DocumentEditorContext.Provider value={editor}><PublishPopover map={{ ...wells, updatedAt: "2026-10-09T00:00:00Z" }} onChange={() => { changed += 1; }} /></DocumentEditorContext.Provider>));
  await settle();
  expect(ticked()).toEqual(["name", "opened"]);
  // The assistant takes a field out while the panel stands open.
  let end!: () => void;
  const turn = editor.turn(() => new Promise<void>((resolve) => { end = resolve; }));
  await tick("kind", true);
  expect(sent).toEqual([]);
  list = ["name"];
  sequence.accept({ editRevision: "r3" });
  await act(async () => { end(); await turn; });
  await settle();
  expect([sent, list]).toEqual([[["name", "kind"]], ["name", "kind"]]);
  // A list that cannot be read by then is not guessed at.
  const second = editor.turn(() => new Promise<void>((resolve) => { end = resolve; }));
  await tick("opened", true);
  sequence.accept({ editRevision: "r4" });
  blind = true;
  await act(async () => { end(); await second; });
  await settle();
  expect(sent).toHaveLength(1);
  expect(container.textContent).toContain(NOT_SAVED);
});

it("says under the layer that the way back to the automatic set was not saved", async () => {
  answer = cut;
  await press("Reset to automatic");
  expect([sent, ticked(), alerts()]).toEqual([[null], ["name"], [NOT_SAVED]]);
});

it("does not take a layer whose fields could not be read for one on the automatic set", async () => {
  answer = cut; blind = true;
  await press("Reset to automatic");
  expect(alerts()).toContain(NOT_KNOWN);
});
