import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PublishedPause } from "@/lib/publish/published-pause";
import { PublishChip, PublishedChip } from "./PublishChip";
import { withBuilderRecovery } from "./builder/BuilderRecovery";
import { PublishedPauseProvider } from "./published-pause";
import { PublishedLink } from "./projects/ItemCards";
import { PauseMark, noteLeft } from "./shell/PauseMark";
import { HostElement, HostEvent, installDomHost } from "./testing/dom-host";
import type { MapOverview } from "./api";

/** A pause of the published maps as the pages around them show it: the mark
 * in the header with its note, and the chips of what is published. */
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {} }) }));

const NOTICE: PublishedPause = { sentence: "Visitors see “Map unavailable” until the pause is lifted.",
  link: { label: "How to lift the pause", href: "https://docs.example.test/lift" } };

let host: ReturnType<typeof installDomHost>;
let root: ReturnType<typeof createRoot>;
let container: HostElement;
let answer: () => Promise<Response>;

beforeEach(() => {
  answer = async () => Response.json({ publishedPause: NOTICE });
  vi.stubGlobal("fetch", vi.fn(() => answer()));
  host = installDomHost();
  Object.defineProperty(HostElement.prototype, "getBoundingClientRect", { configurable: true, value: () => ({ left: 200, top: 10, bottom: 46 }) });
  container = host.document.createElement("div");
  host.document.body.appendChild(container);
  root = createRoot(container as unknown as Element);
});
afterEach(() => {
  act(() => root.unmount());
  host.uninstall();
  delete (HostElement.prototype as unknown as Record<string, unknown>).getBoundingClientRect;
  vi.unstubAllGlobals();
});

const show = (pause: PublishedPause | null) => act(async () => root.render(
  <PublishedPauseProvider initial={pause}>
    <PauseMark />
    <p><PublishChip published /><PublishChip published={false} /><PublishedChip live="2 published" paused="2 paused" /></p>
    <PublishedLink map={{ id: "m", name: "Wells", publishToken: "token" } as MapOverview} />
  </PublishedPauseProvider>));
const mark = () => host.document.querySelector('[aria-label="Published maps are paused"]');
const note = () => host.document.querySelector('[id="pause-note"]');
const chips = () => container.querySelectorAll("p")[0].childNodes.map(chip => chip.textContent);
const back = () => act(async () => { (host.window as unknown as { dispatchEvent(e: unknown): void }).dispatchEvent(new HostEvent("focus")); });

describe("a page while published maps are paused", () => {
  it("shows no mark and green chips while they are open", async () => {
    await show(null);
    expect(mark()).toBeNull();
    expect(chips()).toEqual(["Published", "Draft", "2 published"]);
    expect(container.querySelectorAll("a").map(a => a.getAttribute("href"))).toEqual(["/v/token"]);
  });

  it("says Paused on what is published, leaves a draft a draft, and offers no way to a page that opens for nobody", async () => {
    await show(NOTICE);
    expect(chips()).toEqual(["Paused", "Draft", "2 paused"]);
    expect(container.querySelectorAll("a")).toHaveLength(0);
  });

  it("opens the sentence and the way on from the mark, and puts them away on Escape with the focus back", async () => {
    await show(NOTICE);
    expect(note()).toBeNull();
    await act(async () => { mark()!.click(); });
    expect(note()!.textContent).toBe(`${NOTICE.sentence} How to lift the pause`);
    expect(note()!.querySelector("a")!.getAttribute("href")).toBe(NOTICE.link!.href);
    expect(host.document.activeElement).toBe(note());
    await act(async () => { host.document.dispatchEvent(Object.assign(new HostEvent("keydown", { bubbles: true, cancelable: true }), { key: "Escape" })); });
    expect(note()).toBeNull();
    expect(host.document.activeElement).toBe(mark());
  });

  it("puts the mark away beside a map builder, whose Publish button is that mark, and nowhere else", async () => {
    const Builder = withBuilderRecovery(() => <p>the builder</p>);
    await act(async () => root.render(<Builder />));
    expect(host.document.querySelectorAll("[data-publish-says-pause]")).toHaveLength(1);
    const rules = readFileSync("src/components/shell/PauseMark.module.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "").match(/[^{}]+\{[^}]*\}/g)!;
    expect(rules.filter(rule => /\.mark \{\s*display: none/.test(rule)).map(rule => rule.split("{")[0].trim()))
      .toEqual([":global(body:has([data-publish-says-pause])) .mark"]);
  });

  it("asks again when the person comes back to the tab, and keeps what it knew when nothing answers", async () => {
    await show(NOTICE);
    answer = async () => { throw new Error("offline"); };
    await back();
    expect(mark()).not.toBeNull();
    answer = async () => Response.json({ publishedPause: null });
    await back();
    expect(mark()).toBeNull();
    expect(chips()).toEqual(["Published", "Draft", "2 published"]);
    answer = async () => Response.json({ publishedPause: NOTICE });
    await back();
    expect(mark()).not.toBeNull();
  });
});

it("keeps the note under the mark and inside the window", () => {
  expect(noteLeft(300, 320, 1280)).toBe(300);
  expect(noteLeft(180, 320, 390)).toBe(56);
  expect(noteLeft(180, 320, 330)).toBe(14);
});
