import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PublishedPauseProvider } from "@/components/published-pause";
import { SignedIn } from "@/components/sharing/signed-in";
import type { MapWithLayers } from "@/lib/metadata/maps";
import { HostElement, installDomHost } from "../../testing/dom-host";
import { DraftChoicesProvider } from "./draft-choices";
import { PublishControl } from "./PublishControl";

/**
 * What a draft's readers will be able to do, chosen in the Publish panel
 * before the map is public: where the choices start, how long they are kept,
 * and that publishing takes them along in its one request. The server is a
 * fake that keeps what it is sent.
 */
const app = vi.hoisted(() => ({ theme: "light" as "light" | "dark" }));
vi.mock("@/components/theme", () => ({ useTheme: () => ({ theme: app.theme }) }));

const LENA = { name: "Lena Vogel", sqlName: "lena_vogel" }, JONAS = { name: "Jonas Weber", sqlName: "jonas_weber" };
const CONTROLS = ["3D tilt", "Fit to data", "Light / dark", "Basemap picker", "Cursor coordinates"];
const ON = { tilt: true, fit: true, theme: true, basemap: true, coords: true };
const ALWAYS = "Zoom and north are always on.", NEXT_LOAD = "Changes reach the live link on the next load.";
const NO_ONE = "No one can publish maps on this instance.";

const draft = (over: Partial<MapWithLayers> = {}): MapWithLayers =>
  ({ id: "m", name: "Harbour", layers: [], updatedAt: "2026-10-08T00:00:00Z", owner: LENA, publishToken: null, publishedAt: null, published: false, ...over }) as unknown as MapWithLayers;
const LIVE = { publishToken: "tok", publishedAt: "2026-10-09T00:00:00Z", published: true };

let rule: string;
let answers: (() => Response | Promise<Response>)[];
let writes: { method: string; url: string; body: unknown }[];
let host: ReturnType<typeof installDomHost>;
let root: ReturnType<typeof createRoot>;
let container: HostElement;

beforeEach(() => {
  app.theme = "light"; rule = "everyone"; answers = []; writes = [];
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input), method = init?.method ?? "GET";
    if (method !== "GET") {
      writes.push({ method, url, body: JSON.parse(String(init!.body)) });
      return answers.shift()?.() ?? Response.json({ token: "tok", publishedAt: "2026-10-09T00:00:00Z" });
    }
    if (url === "/api/config") return Response.json({ rules: { "publishing.publish": rule, "publishing.embedding": "any" } });
    if (url === "/api/account") return Response.json({ account: { id: "a1", isAdmin: false } });
    if (url === "/api/maps/m/published-fields") return Response.json({ layers: [] });
    if (url === "/api/maps/m/publish") return Response.json({ token: "tok", publishedAt: "2026-10-09T00:00:00Z", theme: "dark", viewerControls: { ...ON, fit: false } });
    return Response.json({ error: { code: "not_found", message: "Not found." } }, { status: 404 });
  }));
  host = installDomHost();
  Object.assign(host.window, { location: { origin: "https://maps.example.test" }, innerHeight: 900 });
  Object.assign(HostElement.prototype, { getBoundingClientRect: () => ({ top: 0 }) });
  container = host.document.createElement("div");
  host.document.body.appendChild(container);
  root = createRoot(container as unknown as Element);
});
afterEach(() => {
  act(() => root.unmount());
  host.uninstall();
  Reflect.deleteProperty(HostElement.prototype, "getBoundingClientRect");
  vi.unstubAllGlobals();
});

const settle = async () => { for (let i = 0; i < 4; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); }); };
const button = (text: string) => container.querySelectorAll("button").find((b) => b.textContent === text);
const press = async (text: string) => { await act(async () => button(text)!.click()); await settle(); };
const box = (text: string) => container.querySelectorAll("label").find((l) => l.textContent === text)?.querySelector("input");
const props = (element: HostElement) =>
  (element as unknown as Record<string, Record<string, (event: unknown) => void>>)[Object.keys(element).find((name) => name.startsWith("__reactProps$"))!];
const turn = (text: string, checked: boolean) => act(async () => props(box(text)!).onChange({ currentTarget: { checked } }));

/** The builder around the button, on a computer or in a phone's form, which
 * draws a button of its own. */
const draw = async (map = draft(), { me = LENA, form = "computer", paused = false } = {}) => {
  await act(async () => root.render(
    <SignedIn account={me}>
      <PublishedPauseProvider initial={paused ? { by: null, sentence: "Visitors see that it is paused.", link: null } as never : null}>
        <DraftChoicesProvider map={map}><PublishControl key={form} map={map} onChange={() => {}} /></DraftChoicesProvider>
      </PublishedPauseProvider>
    </SignedIn>));
  await settle();
};
const panel = () => container.querySelector('[id="publish-popover"]');
const toggle = async () => { await act(async () => container.querySelector('[aria-controls="publish-popover"]')!.click()); await settle(); };
const shown = () => ({
  mode: ["Light", "Dark"].filter((mode) => button(mode)?.getAttribute("aria-pressed") === "true").join(),
  off: CONTROLS.filter((name) => !box(name)!.checked),
});

describe("a draft's choices in the Publish panel", () => {
  it("start as a first publish does, under the button", async () => {
    app.theme = "dark";
    await draw(); await toggle();
    expect(shown()).toEqual({ mode: "Dark", off: [] });
    expect(panel()!.textContent.indexOf("Publish map")).toBeLessThan(panel()!.textContent.indexOf("Opens in"));
    expect(panel()!.textContent).toContain(ALWAYS);
    // There is no live link yet that a change could reach.
    expect(panel()!.textContent).not.toContain(NEXT_LOAD);
    for (const name of ["Zoom", "North"]) expect([box(name)!.checked, box(name)!.disabled], name).toEqual([true, true]);
    for (const name of CONTROLS) expect(box(name)!.disabled, name).toBe(false);
  });

  it("follow the app's mode until one is picked, and not after", async () => {
    await draw(); await toggle();
    await turn("3D tilt", false);
    app.theme = "dark"; await draw();
    expect(shown()).toEqual({ mode: "Dark", off: ["3D tilt"] });
    // Picking the mode that is on already is a pick as well.
    await press("Dark");
    app.theme = "light"; await draw();
    expect(shown()).toEqual({ mode: "Dark", off: ["3D tilt"] });
    await press("Light");
    expect(shown().mode).toBe("Light");
    expect(writes).toEqual([]);
  });

  it("go out in the one request that publishes the map", async () => {
    await draw(); await toggle();
    await press("Dark");
    await turn("Basemap picker", false); await turn("Cursor coordinates", false); await turn("Basemap picker", true);
    await press("Publish map");
    expect(writes).toEqual([{ method: "POST", url: "/api/maps/m/publish", body: { theme: "dark", viewerControls: { ...ON, coords: false } } }]);
  });

  it("stay through a closed panel, a phone's form and a refusal, and go out with the second try", async () => {
    answers = [() => Response.json({ error: { code: "conflict", message: "Somebody was faster." } }, { status: 409 })];
    await draw(); await toggle();
    await press("Dark"); await turn("Fit to data", false);
    await toggle();
    expect(panel()).toBeNull();
    await toggle();
    expect(shown()).toEqual({ mode: "Dark", off: ["Fit to data"] });
    await draw(draft(), { form: "phone" }); await toggle();
    expect(shown()).toEqual({ mode: "Dark", off: ["Fit to data"] });
    await press("Publish map");
    expect(panel()!.textContent).toContain("Somebody was faster.");
    expect(shown()).toEqual({ mode: "Dark", off: ["Fit to data"] });
    await press("Publish map");
    expect(writes.map((write) => write.body)).toEqual([1, 2].map(() => ({ theme: "dark", viewerControls: { ...ON, fit: false } })));
  });

  it("stay when the map is named first, whether the name or the publishing is refused", async () => {
    const no = () => Response.json({ error: { code: "invalid_request", message: "No." } }, { status: 400 });
    answers = [no, () => Response.json({ id: "m", editRevision: "r2" }), no];
    await draw(draft({ name: "Untitled map" })); await toggle();
    await turn("Light / dark", false);
    await act(async () => props(panel()!.querySelector("input[aria-describedby]")!).onChange({ target: { value: "Harbour" } }));
    await press("Publish map");
    expect([writes.map((write) => write.method), shown().off]).toEqual([["PATCH"], ["Light / dark"]]);
    await press("Publish map");
    await draw();
    expect([writes.map((write) => write.method), shown().off]).toEqual([["PATCH", "PATCH", "POST"], ["Light / dark"]]);
    expect(writes[2].body).toEqual({ theme: "light", viewerControls: { ...ON, theme: false } });
  });

  it("wait while the map is being published, since the request has them already", async () => {
    let land: (answer: Response) => void = () => {};
    answers = [() => new Promise((resolve) => { land = resolve; })];
    await draw(); await toggle();
    await press("Publish map");
    for (const name of CONTROLS) expect(box(name)!.disabled, name).toBe(true);
    expect(button("Dark")!.disabled).toBe(true);
    await act(async () => land(Response.json({ error: { code: "busy", message: "Busy." } }, { status: 503 }))); await settle();
    expect([box("3D tilt")!.disabled, button("Dark")!.disabled]).toEqual([false, false]);
  });

  it("have done their work once the map is published, and start anew after Unpublish", async () => {
    await draw(); await toggle();
    await press("Dark"); await turn("3D tilt", false);
    await draw(draft(LIVE));
    // The published map has its own, as the server keeps them.
    expect(shown()).toEqual({ mode: "Dark", off: ["Fit to data"] });
    expect(panel()!.textContent).toContain(`${ALWAYS}${NEXT_LOAD}`);
    await draw();
    expect(shown()).toEqual({ mode: "Light", off: [] });
  });

  it("are gone with the map's page", async () => {
    await draw(); await toggle();
    await press("Dark"); await turn("3D tilt", false);
    act(() => root.unmount());
    root = createRoot(container as unknown as Element);
    await draw(); await toggle();
    expect(shown()).toEqual({ mode: "Light", off: [] });
  });

  it("are shown and off where this instance does not let the person publish, and say why", async () => {
    rule = "none";
    await draw(); await toggle();
    expect(shown()).toEqual({ mode: "Light", off: [] });
    for (const name of CONTROLS) expect(box(name)!.disabled, name).toBe(true);
    for (const mode of ["Light", "Dark"]) expect(button(mode)!.disabled, mode).toBe(true);
    expect(container.querySelector(`[title="${NO_ONE}"]`)!.textContent).toContain("Opens in");
  });

  it("work while published maps are paused", async () => {
    await draw(draft(), { paused: true }); await toggle();
    await press("Dark"); await turn("3D tilt", false);
    await press("Publish map");
    expect(writes[0].body).toEqual({ theme: "dark", viewerControls: { ...ON, tilt: false } });
  });

  it("are not offered on somebody else's draft", async () => {
    await draw(draft(), { me: JONAS }); await toggle();
    expect(panel()!.textContent).toContain("Only Lena can publish this map");
    expect(panel()!.textContent).not.toContain("Opens in");
    expect(panel()!.textContent).not.toContain(ALWAYS);
  });
});
