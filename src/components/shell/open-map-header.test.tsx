import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cssBlocks } from "../testing/css-rules";
import { installDomHost, type HostElement } from "../testing/dom-host";
import { InstanceChip } from "./InstanceChip";
import { contributePath, releasePath } from "./path-model";

/**
 * Over an open map the header holds the logo, the project and the map's name,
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

describe("the order in which the open map's header gives way", () => {
  const css = readFileSync("src/app/(workspace)/layout.module.css", "utf8");
  // The rules outside any width: what a narrower row adds only lowers a least.
  const body = (selector: string) => cssBlocks(css).find((block) => block.selector === selector && !block.nested)?.body ?? "";
  const shrink = (selector: string) => {
    const [, long] = body(selector).match(/flex-shrink:\s*(\d+)/) ?? [];
    const [, short] = body(selector).match(/flex:\s*\d+\s+(\d+)/) ?? [];
    return Number(long ?? short);
  };
  const card = ".headCard[data-open-map]";

  it("takes from the search before who changed the map, and from the card last", () => {
    const search = shrink(`${card} ~ [id="header-actions-start"] > *`);
    const changed = shrink(`${card} ~ [id="header-attribution-slot"] > *`);
    // A pixel's part that reached the next one early would already cut a name.
    expect(search / changed).toBeGreaterThanOrEqual(1e5);
    expect(changed / shrink(card)).toBeGreaterThanOrEqual(1e5);
  });

  it("starts the card where only the project's name is cut, and takes that name first", () => {
    expect(body(card)).toMatch(/(^|[\s;])width:\s*min-content/);
    expect(body(card)).toMatch(/max-width:\s*max-content/);
    expect(shrink(".crumbs[data-open-map] .crumbLink")).toBeGreaterThanOrEqual(1e5);
    expect(body(".crumbs[data-open-map] .crumbLink")).toContain("minmax(var(--project-least), max-content)");
  });

  it("cuts the map's name for want of room alone, however long it is", () => {
    const named = cssBlocks(readFileSync("src/components/builder/MapBuilder.module.css", "utf8")).filter((block) => block.selector === ".mapName");
    expect(named.map((block) => block.body.trim())).toEqual(["max-width: none;"]);
  });
});
