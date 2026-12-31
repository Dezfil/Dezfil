import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cssBlocks } from "../testing/css-rules";
import { installDomHost, type HostElement } from "../testing/dom-host";
import { InstanceChip } from "./InstanceChip";
import { contributePath, releasePath } from "./path-model";

/**
 * Over an open item the header holds the logo, the item's path and its name,
 * and when the row is short they give way in one order that the stylesheet
 * keeps. What is drawn at a width is a browser's to measure; here stands that
 * the order is written down, each part a great deal readier than the next.
 */

const page = vi.hoisted(() => ({ path: "/maps/m1" }));
vi.mock("next/navigation", () => ({ usePathname: () => page.path }));

describe("the workspace's name in the header", () => {
  let host: ReturnType<typeof installDomHost>, root: ReturnType<typeof createRoot>, box: HostElement;
  beforeEach(() => {
    host = installDomHost();
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ instanceName: "Berlin Mobility Lab" })));
    box = host.document.createElement("div");
    host.document.body.appendChild(box);
    root = createRoot(box as unknown as Element);
  });
  afterEach(() => { act(() => root.unmount()); host.uninstall(); vi.unstubAllGlobals(); });

  it("leaves its room to an open map's name and is back when the map goes", async () => {
    page.path = "/maps/m1";
    await act(async () => root.render(<InstanceChip />));
    expect(box.textContent).toBe("Berlin Mobility Lab");
    await act(async () => contributePath("/maps/m1", { name: "Cyclist collisions 2025", projectId: null }));
    expect(box.textContent).toBe("");
    await act(async () => releasePath("/maps/m1"));
    expect(box.textContent).toBe("Berlin Mobility Lab");
  });

  it("stays on a workflow that is open", async () => {
    page.path = "/workflows/w1";
    await act(async () => root.render(<InstanceChip />));
    await act(async () => contributePath("/workflows/w1", { name: "Catchments", projectId: null }));
    expect(box.textContent).toBe("Berlin Mobility Lab");
  });
});

describe("the order in which the header over an open item gives way", () => {
  const css = readFileSync("src/app/(workspace)/layout.module.css", "utf8");
  // The rules outside any width: what a narrower row adds only lowers a least.
  const body = (selector: string) => cssBlocks(css).find((block) => block.selector === selector && !block.nested)?.body ?? "";
  const shrink = (selector: string) => {
    const [, long] = body(selector).match(/flex-shrink:\s*(\d+)/) ?? [];
    const [, short] = body(selector).match(/flex:\s*\d+\s+(\d+)/) ?? [];
    return Number(long ?? short);
  };
  const card = ".headCard[data-open-item]", path = ".crumbs[data-open-item]";
  // A pixel's part that reached the next one early would already cut a name.
  const FAR = 1e5;

  it("takes from the search before who changed the item, and from the card last", () => {
    const search = shrink(`${card} ~ [id="header-actions-start"] > *`);
    const changed = shrink(`${card} ~ [id="header-attribution-slot"] > *`);
    expect(search / changed).toBeGreaterThanOrEqual(FAR);
    expect(changed / shrink(card)).toBeGreaterThanOrEqual(FAR);
  });

  it("takes the workspace's name first, then the project's, then the section's, and the item's own last", () => {
    expect(shrink(`${card} .instChip`)).toBeGreaterThanOrEqual(FAR);
    const project = shrink(`${path} .crumbLink`), section = shrink(`${path} .crumbLink[data-path-section]`);
    expect(project / section).toBeGreaterThanOrEqual(FAR);
    expect(section).toBeGreaterThanOrEqual(FAR);
    // In a narrow row the workspace's name has left altogether.
    expect(cssBlocks(css).filter((block) => block.selector === `${card} .instChip`).map((block) => block.body.trim())).toContain("display: none;");
  });

  it("leaves the workspace's name a few letters, or nothing of it", () => {
    // What scrolls or hides has no least width of its own in a row.
    expect(body(`${card} .instChip`)).toMatch(/overflow:\s*visible/);
    expect(body(`${card} .instChip`)).toMatch(/minmax\(56px, max-content\)/);
  });

  it("starts the card where only what stands before the item's name is cut", () => {
    expect(body(card)).toMatch(/(^|[\s;])width:\s*min-content/);
    expect(body(card)).toMatch(/max-width:\s*max-content/);
    expect(body(`${path} .crumbLink`)).toContain("minmax(var(--project-least), max-content)");
    expect(body(`${path} .crumbLink[data-path-section]`)).toMatch(/minmax\(\d+px, max-content\)/);
  });

  it("cuts the item's name for want of room alone, however long it is", () => {
    for (const file of ["builder/MapBuilder", "WorkflowScreen"]) {
      const names = cssBlocks(readFileSync(`src/components/${file}.module.css`, "utf8")).filter((block) => [".name", ".plainName"].includes(block.selector));
      expect(names, file).toHaveLength(2);
      for (const { body } of names) expect(body, file).not.toMatch(/max-width/);
    }
  });
});
