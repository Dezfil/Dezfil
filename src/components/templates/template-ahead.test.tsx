import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TemplateCard as Card } from "@/lib/templates/card";
import { callOffAhead, readAhead } from "../map-ahead";
import { loadMapCode } from "../map/map-code";
import { installDomHost, type HostElement } from "../testing/dom-host";
import { TemplateCard } from "./TemplateCard";
import { RESTS_MS, useTemplateCodeAtRest } from "./template-ahead";

/**
 * Pointing at a template begins to load it: a pointer that rests, the
 * keyboard's focus, a finger that goes down. Crossing the page, a version that
 * is not here, or a person who saves data begins nothing. And what a page that
 * lists templates loads once it is at rest.
 */

const router = vi.hoisted(() => ({ prefetch: vi.fn(), push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("../map-ahead", () => ({ readAhead: vi.fn(), callOffAhead: vi.fn() }));
vi.mock("../map/map-code", () => ({ loadMapCode: vi.fn(async () => {}) }));

const card = (more: Partial<Card> = {}): Card => ({
  id: "harbour-depths", kind: "map", version: 2, title: "Harbour depths", question: "Where?", place: "Hamburg", tags: [], dataDate: "2026-10",
  sources: [], steps: null, origin: "shipped", installed: 2, listed: null, present: true, size: 1, picture: "not_kept", ...more,
});

let host: ReturnType<typeof installDomHost>, root: ReturnType<typeof createRoot>, page: HostElement;
let idle: (() => void)[];
beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  vi.stubGlobal("navigator", {});
  host = installDomHost();
  idle = [];
  Object.assign(window, { requestIdleCallback: (work: () => void) => idle.push(work), cancelIdleCallback: (id: number) => { idle[id - 1] = () => {}; } });
  page = host.document.createElement("div");
  host.document.body.appendChild(page);
  root = createRoot(page as unknown as Element);
});
afterEach(() => {
  act(() => root.unmount());
  host.uninstall();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function draw(one: Card) {
  await act(async () => root.render(
    <TemplateCard card={one} index={0} theme="light" groupOf={() => null} labelOf={null} onOpen={() => {}} onCopy={() => {}} />));
  const article = page.querySelector("article")!;
  const key = Object.keys(article).find((name) => name.startsWith("__reactProps$"))!;
  const on = (article as unknown as Record<string, Record<string, (event: object) => void>>)[key];
  const event = { pointerType: "mouse", button: 0, currentTarget: article, relatedTarget: null };
  return (name: string, more: object = {}) => act(async () => on[`on${name}`]({ ...event, ...more }));
}
const MAP = "template.harbour-depths.2.map";

describe("pointing at a template", () => {
  it.each(["PointerEnter", "Focus"])("begins to load its page and its map once that rests (%s)", async (name) => {
    const point = await draw(card());
    await point(name);
    vi.advanceTimersByTime(RESTS_MS - 1);
    expect(readAhead).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(readAhead).toHaveBeenCalledExactlyOnceWith(MAP);
    expect(router.prefetch).toHaveBeenCalledExactlyOnceWith("/templates/harbour-depths", { kind: "full" });
  });

  it.each([["PointerEnter", "PointerLeave"], ["Focus", "Blur"]])("begins nothing on the way across (%s, %s)", async (on, off) => {
    const point = await draw(card());
    await point(on);
    await point(off);
    vi.advanceTimersByTime(RESTS_MS * 5);
    expect(readAhead).not.toHaveBeenCalled();
    expect(router.prefetch).not.toHaveBeenCalled();
  });

  it("begins at once as a button or a finger goes down, which does not rest first", async () => {
    const point = await draw(card());
    await point("PointerEnter", { pointerType: "touch" });
    vi.advanceTimersByTime(RESTS_MS * 5);
    expect(readAhead).not.toHaveBeenCalled();
    await point("PointerDown", { pointerType: "touch" });
    expect(readAhead).toHaveBeenCalledExactlyOnceWith(MAP);
    // The finger scrolls the page after all.
    await point("PointerCancel");
    expect(callOffAhead).toHaveBeenCalledExactlyOnceWith(MAP);
  });

  it("begins once for a press that follows a rest at once", async () => {
    const point = await draw(card());
    await point("PointerEnter");
    await point("PointerDown");
    vi.advanceTimersByTime(RESTS_MS * 5);
    expect(readAhead).toHaveBeenCalledTimes(1);
  });

  it("begins nothing where the person saves data, or for a version that an open downloads first", async () => {
    await (await draw(card({ present: false })))("PointerDown");
    vi.stubGlobal("navigator", { connection: { saveData: true } });
    await (await draw(card()))("PointerDown");
    await (await draw(card()))("PointerDown", { button: 2 });
    expect(readAhead).not.toHaveBeenCalled();
    expect(router.prefetch).not.toHaveBeenCalled();
  });

  it("loads the page alone of a workflow example, which draws no map", async () => {
    await (await draw(card({ kind: "workflow", steps: [] })))("PointerDown");
    expect(router.prefetch).toHaveBeenCalledTimes(1);
    expect(readAhead).not.toHaveBeenCalled();
  });
});

describe("a page that lists templates", () => {
  function Listing({ hasCome, templates }: { hasCome: boolean; templates: Card[] | null }) {
    useTemplateCodeAtRest(hasCome, templates);
    return null;
  }
  const list = (hasCome: boolean, templates: Card[] | null) => act(async () => root.render(<Listing hasCome={hasCome} templates={templates} />));
  const rest = () => { for (const work of idle.splice(0)) work(); };
  const absent = card({ id: "absent", present: false }), flow = card({ id: "flow", kind: "workflow" });

  it("loads a map's code and a template page's once it has come and is idle, and no map", async () => {
    await list(false, null);
    rest();
    expect(loadMapCode).not.toHaveBeenCalled();
    await list(true, [absent, flow, card(), card({ id: "other" })]);
    expect(loadMapCode).not.toHaveBeenCalled();
    rest();
    expect(loadMapCode).toHaveBeenCalledTimes(1);
    expect(router.prefetch).toHaveBeenCalledExactlyOnceWith("/templates/harbour-depths", { kind: "full" });
    expect(readAhead).not.toHaveBeenCalled();
  });

  it("loads a map's code where no template is listed, and nothing where the person saves data", async () => {
    await list(true, null);
    rest();
    expect(loadMapCode).toHaveBeenCalledTimes(1);
    expect(router.prefetch).not.toHaveBeenCalled();
    await act(async () => root.render(null));
    vi.stubGlobal("navigator", { connection: { saveData: true } });
    await list(true, [card()]);
    rest();
    expect(loadMapCode).toHaveBeenCalledTimes(1);
    expect(router.prefetch).not.toHaveBeenCalled();
  });
});
