import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { MapOverview } from "../api";
import { cssBlocks, cssRules, outranks, reachesInState, specificity } from "../testing/css-rules";
import { installDomHost, type HostElement } from "../testing/dom-host";
import { SignedIn } from "../sharing/signed-in";
import type { WorkflowListing } from "../workflow-model";
import { MapCard, WorkflowCard } from "./ItemCards";

/**
 * A map's and a workflow's card standing alone, on no project's page: name
 * and time share a line, and each keeps its time on hover and focus where the
 * gallery would fade it.
 */

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("../MapStrip", () => ({ MapStrip: () => null }));
vi.mock("../WorkflowThumb", () => ({ WorkflowThumb: () => <i data-graph="" /> }));
vi.mock("../gallery-icons", async (original) => ({ ...await original<object>(), MapPlaceholder: () => <i data-placeholder="" /> }));

const AT = "2026-10-02T14:00:00Z";
const ada = { name: "Ada Okafor", sqlName: "ada" };
const depot = {
  id: "m", name: "Depot", owner: ada, projectId: null, layerCount: 1, layerColors: [], published: true,
  publishToken: "tok", updatedAt: AT, lastChangedAt: AT, lastChangedBy: ada,
} as unknown as MapOverview;
const flow = {
  id: "w", name: "Flow", owner: ada, origin: "workflow", projectId: null, updatedAt: AT, lastChangedAt: AT,
  lastChangedBy: ada, summary: { nodes: 1, sources: 0, liveOutputs: 0, status: "up_to_date", count: 0 }, steps: [],
} as unknown as WorkflowListing;

let host: ReturnType<typeof installDomHost>;
let container: HostElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  host = installDomHost();
  container = host.document.createElement("div");
  host.document.body.appendChild(container);
  root = createRoot(container as unknown as Element);
});
afterEach(() => {
  act(() => root.unmount());
  host.uninstall();
});

const keeps = cssRules("src/components/projects/ItemCards.module.css")
  .filter((r) => r.selector.includes("cardWhen") && /opacity:\s*1\s*;/.test(r.body));
const fades = cssRules("src/components/gallery.module.css")
  .filter((r) => r.selector.includes("cardWhen") && /opacity:\s*0\s*;/.test(r.body));

it.each([
  [2, ["rgb(1, 2, 3)", "rgb(4, 5, 6)"], "2 layers"],
  [1, ["rgb(7, 8, 9)"], "1 layer"],
  [0, [], "0 layers"],
] as const)("counts a map's %i layers in its body after the publication pill, with their colour dots, nothing over its picture; the owner's pill and the published view's action stay", async (layerCount, layerColors, words) => {
  await act(async () => {
    root.render(
      <SignedIn account={{ name: "Bo Lindqvist", sqlName: "bo" }}>
        <MapCard map={{ ...depot, layerCount, layerColors: [...layerColors] } as MapOverview} owner={ada} />
      </SignedIn>,
    );
  });
  const card = container.querySelector("article")!;
  expect(card.querySelector("[data-strip]")!.children, "the picture alone in its strip").toHaveLength(0);
  const count = card.querySelector("[data-layer-count]")!;
  expect(count.textContent).toBe(words);
  expect(count.querySelectorAll("i").map((dot) => dot.style.getPropertyValue("background"))).toEqual(layerColors);
  const [pill, next] = count.parentElement!.children;
  expect(pill.textContent).toBe("Published");
  expect(next).toBe(count);
  expect(card.children.some((child) => child.hasAttribute("data-owner-pill")), "the owner's pill on the card").toBe(true);
  expect(card.querySelector('[aria-label="Open the published view of Depot"]')?.parentElement?.parentElement).toBe(card);
});

it.each(["hover", "focus-within"])("keeps a lone card's time under :%s, outranking the gallery's fade", async (state) => {
  await act(async () => {
    root.render(
      <SignedIn account={ada}>
        <MapCard map={depot} owner={null} />
        <WorkflowCard workflow={flow} lastRun={null} groupOf={() => null} owner={null} />
      </SignedIn>,
    );
  });
  const cards = container.querySelectorAll("article");
  expect(cards.map((c) => c.getAttribute("data-sec-card"))).toEqual(["map", "workflow"]);
  for (const card of cards) {
    const time = card.querySelectorAll("span").find((s) => s.className.includes("cardWhen"))!;
    const fade = fades.filter((r) => reachesInState(r, state, card, time));
    const keep = keeps.filter((r) => reachesInState(r, state, card, time));
    expect(fade.length).toBeGreaterThan(0);
    expect(keep.length, `a rule keeps the ${card.getAttribute("data-sec-card")} card's time`).toBeGreaterThan(0);
    for (const f of fade) {
      expect(keep.some((k) => outranks(specificity(k.selector), specificity(f.selector)))).toBe(true);
    }
  }
});

it.each([
  ["no nodes", "placeholder", { steps: [], summary: { ...flow.summary, nodes: 0 } }],
  ["nodes", "graph", { steps: [{ id: "s" }] }],
])("a workflow card with %s draws the %s in its picture", async (_, drawn, shape) => {
  await act(async () => {
    root.render(
      <SignedIn account={ada}>
        <WorkflowCard workflow={{ ...flow, ...shape } as WorkflowListing} lastRun={null} groupOf={() => null} owner={null} />
      </SignedIn>,
    );
  });
  const strip = container.querySelectorAll("div").find((d) => d.className.includes("strip"))!;
  expect(strip.querySelectorAll("[data-placeholder]").length, "the placeholder").toBe(drawn === "placeholder" ? 1 : 0);
  expect(strip.querySelectorAll("[data-graph]").length, "the graph").toBe(drawn === "graph" ? 1 : 0);
});

it.each([
  ["nothing ran and the history is read", "never_run", null, "Never run"],
  ["nothing ran and it is being read", "never_run", "pending", "Never run"],
  // Its steps are up to date and its history was cleared: only the second word says so.
  ["the status says something else", "up_to_date", null, "Up to dateNever run"],
] as const)("says once that a workflow never ran, where %s", async (_, status, lastRun, words) => {
  await act(async () => {
    root.render(
      <SignedIn account={ada}>
        <WorkflowCard workflow={{ ...flow, summary: { ...flow.summary, status } } as WorkflowListing} lastRun={lastRun} groupOf={() => null} owner={null} />
      </SignedIn>,
    );
  });
  expect(container.querySelectorAll("div").find((d) => d.className.includes("cardChips"))!.textContent).toBe(words);
});

it("shows what can be done with a card where nothing can point at it", () => {
  const css = readFileSync("src/components/gallery.module.css", "utf8");
  const touch = cssBlocks([...css.matchAll(/@media \(hover: none\) \{((?:[^{}]*\{[^{}]*\})*)[^{}]*\}/g)].map(([, inside]) => inside).join("\n"));
  expect(touch.filter(({ selector }) => selector === ".acts").map(({ body }) => body.replace(/\s+/g, " ").trim())).toEqual(["opacity: 1; transform: none;"]);
});
