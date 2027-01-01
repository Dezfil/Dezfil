import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MapOverview, TableListing } from "../api";
import { cssBlocks } from "../testing/css-rules";
import { HostEvent, installDomHost, type HostElement } from "../testing/dom-host";
import { SignedIn } from "../sharing/signed-in";
import type { WorkflowListing } from "../workflow-model";
import { HomeSections, type HomeView, type LastRuns } from "./HomeSections";
import { BUILT_IN_PICTURE_BASEMAPS } from "@/lib/test-support/basemaps";

/**
 * A project's cards as Bo reads them: his published map Depot, Ada's draft
 * map Survey, Ada's workflow Flow, his own workflow Mine and Ada's dataset
 * roads. Each card is a link named for its item that opens the item's page
 * by click or Enter; someone else's carries its owner's pill in the corner,
 * outside the link; a published map alone carries the published view's
 * link beside it; and the name has a line to itself over the one that says
 * who changed the item and when.
 */

const nav = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => nav }));
vi.mock("../MapStrip", () => ({ MapStrip: () => null }));
vi.mock("../WorkflowThumb", () => ({ WorkflowThumb: () => null }));

const ada = { name: "Ada Okafor", sqlName: "ada" };
const bo = { name: "Bo Lindqvist", sqlName: "bo" };
const AT = "2026-10-02T14:00:00Z";
const map = (id: string, name: string, owner: typeof ada, publishToken: string | null) =>
  ({
    id, name, owner, projectId: "p", layerCount: 2, layerColors: [], published: publishToken !== null, publishToken,
    updatedAt: AT, lastChangedAt: AT, lastChangedBy: owner,
  }) as unknown as MapOverview;
const workflow = (id: string, name: string, owner: typeof ada) =>
  ({
    id, name, owner, origin: "workflow", projectId: "p", updatedAt: AT, lastChangedAt: AT, lastChangedBy: owner,
    summary: { nodes: 2, sources: 1, liveOutputs: 0, status: "up_to_date", count: 0 }, steps: [],
  }) as unknown as WorkflowListing;
const roads = {
  id: "t-ada", name: "roads", source: "upload", qualifiedName: "ada.roads", owner: ada, projectIds: ["p"], rowCount: 3, sizeBytes: 2048,
  geometryColumn: "geom", geometryType: "LINESTRING", importedAt: AT, createdAt: AT,
} as unknown as TableListing;

const MAPS = [map("m-bo", "Depot", bo, "tok-depot"), map("m-ada", "Survey", ada, null)];
const WORKFLOWS = [workflow("w-ada", "Flow", ada), workflow("w-bo", "Mine", bo)];

let host: ReturnType<typeof installDomHost>;
let container: HostElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  host = installDomHost();
  container = host.document.createElement("div");
  host.document.body.appendChild(container);
  root = createRoot(container as unknown as Element);
  nav.push.mockClear();
});
afterEach(() => {
  act(() => root.unmount());
  host.uninstall();
});

const mount = (view: HomeView, lastRuns: LastRuns = new Map([["w-ada", "unreadable"]]), tables = [roads], names = new Map<string, string>()) => act(async () => {
  root.render(
    <SignedIn account={bo}>
      <HomeSections pictureBasemaps={BUILT_IN_PICTURE_BASEMAPS}
        projectId="p" maps={MAPS} workflows={WORKFLOWS} tables={tables} names={names}
        lastRuns={lastRuns} view={view} groupOf={() => null}
      />
    </SignedIn>,
  );
});
const cards = () => container.querySelectorAll("[data-sec-card]");
const card = (name: string) => cards().find((c) => c.querySelector(`[aria-label="Open ${name}"]`))!;
const ruleIn = (file: string, selector: string) => cssBlocks(readFileSync(file, "utf8")).find((rule) => rule.selector === selector)!.body;
const press = (el: HostElement, key: string) =>
  act(async () => { el.dispatchEvent(Object.assign(new HostEvent("keydown", { bubbles: true, cancelable: true }), { key })); });

it("counts one row as one on a table's card", async () => {
  await mount("cards", undefined, [{ ...roads, rowCount: 1 }]);
  expect(card("roads").textContent.replace(/\s+/g, " ")).toMatch(/^1 row · 2 KB/);
});

describe("a project's map and workflow cards", () => {
  it("are links named for their item that open its page on a click or on Enter", async () => {
    await mount("cards");
    const links = container.querySelectorAll('[role="link"]');
    expect(links.map((l) => l.getAttribute("aria-label"))).toEqual(["Open Depot", "Open Survey", "Open Flow", "Open Mine", "Open roads"]);
    expect(links.map((l) => l.getAttribute("tabindex"))).toEqual(["0", "0", "0", "0", "0"]);
    expect(card("Survey").querySelector('[title="Survey"]')?.textContent).toBe("Survey");
    await act(async () => links[1].click());
    expect(nav.push).toHaveBeenLastCalledWith("/maps/m-ada");
    await press(links[2], "Enter");
    expect(nav.push).toHaveBeenLastCalledWith("/workflows/w-ada");
    await press(links[3], " ");
    await press(links[3], "Tab");
    expect(nav.push).toHaveBeenCalledTimes(2);
  });

  it("mark someone else's item with its owner's pill in the corner, outside the link, and one's own with none", async () => {
    await mount("cards");
    const pills = cards().map((c) => c.querySelector("[data-owner-pill]"));
    expect(pills.map((p) => p?.getAttribute("data-owner-pill") ?? null)).toEqual([null, "ada", "ada", null, "ada"]);
    for (const pill of pills.filter((p) => p !== null)) {
      expect(pill!.getAttribute("data-placement")).toBe("corner");
      expect(pill!.getAttribute("aria-label")).toBe("Shared by Ada Okafor");
      expect(pill!.closest('[role="link"]')).toBeNull();
    }
    expect(card("Survey").querySelector('[role="link"]')?.getAttribute("aria-label")).toBe("Open Survey");
  });

  it("say a workflow's unreadable run history on its chip", async () => {
    await mount("cards");
    expect(card("Flow").querySelector('[title="The run history couldn\'t be read"]')).not.toBeNull();
    expect(card("Mine").querySelector('[title="The run history couldn\'t be read"]')).toBeNull();
  });
});

describe.each(["cards", "list"] as const)("the published view's link (%s)", (view) => {
  it("stands beside a published map alone, opens the view in a new tab and opens nothing else", async () => {
    await mount(view);
    const anchors = container.querySelectorAll("a").filter((a) => a.getAttribute("href")?.startsWith("/v/"));
    expect(anchors).toHaveLength(1);
    const [link] = anchors;
    expect(link.getAttribute("href")).toBe("/v/tok-depot");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noreferrer");
    expect(link.getAttribute("aria-label")).toBe("Open the published view of Depot");
    expect(link.getAttribute("data-hint")).toBe("Open the published view");
    expect(link.closest('[role="link"]')).toBeNull();
    expect(link.closest("button")).toBeNull();
    await act(async () => link.click());
    expect(nav.push).not.toHaveBeenCalled();
  });
});

describe("the lines under a card's picture", () => {
  it("give the name one to itself, and say who changed it and when on the next, the same for all three kinds", async () => {
    await mount("cards");
    const lines = cards().map((c) => c.querySelector("[title]")!.parentElement!.children.map((line) => line.textContent));
    expect(lines.map(([name]) => name)).toEqual(["Depot", "Survey", "Flow", "Mine", "roads"]);
    const [own, map, workflow, ownWorkflow, dataset] = lines.map(([, when]) => when);
    // One's own says when alone, as everywhere.
    expect(own).not.toBe("");
    expect(ownWorkflow).toBe(own);
    for (const line of [map, workflow, dataset]) expect(line).toBe(`Ada · ${own}`);
    for (const c of cards()) {
      expect(c.querySelector("[data-card-when]")!.className).toContain("when");
      // The gallery's card fades its time on hover: this line is none of it.
      expect(c.querySelectorAll("span").some((el) => el.className.includes("cardWhen"))).toBe(false);
    }
  });

  it("say when a workflow last ran only if it ever ran", async () => {
    await mount("cards", new Map([["w-ada", AT], ["w-bo", null]]));
    expect(card("Flow").querySelector("[data-last-run]")?.textContent).toMatch(/^Ran /);
    expect(card("Mine").querySelector("[data-last-run]")).toBeNull();
    expect(card("Mine").textContent).not.toContain("Never run");
  });
});

it("a dataset card ends a long project name after \"also in\" with an ellipsis, and holds it whole", async () => {
  const long = "Kommunale Wärmeplanung und Leitungsnetze der Stadt Dortmund";
  await mount("cards", new Map(), [{ ...roads, projectIds: ["p", "q"] }], new Map([["q", long]]));
  // An ellipsis is drawn for the text of a block, not for text that stands bare beside a glyph.
  const tag = container.querySelector("[data-also-in]")!, words = tag.querySelector("span")!;
  expect(tag.textContent).toBe(`also in ${long}`);
  expect([words.textContent, words.getAttribute("title")]).toEqual([`also in ${long}`, long]);
  const of = (name: string) => ruleIn("src/components/projects/HomeSections.module.css", name);
  expect(words.className).toContain("ellipsis");
  expect(of(".ellipsis")).toMatch(/min-width: 0;[^]*overflow: hidden;[^]*text-overflow: ellipsis;[^]*white-space: nowrap;/);
  expect(of(".sharedTag")).toContain("max-width: 100%");
});
