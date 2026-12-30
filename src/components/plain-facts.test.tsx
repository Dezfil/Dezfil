import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { DataTable } from "./api";
import type { DataFolder } from "./data-folders";
import { GeometryBadge } from "./GeometryBadge";
import { GeometryChip } from "./table-chips";
import { cssBlocks } from "./testing/css-rules";
import { FolderCard } from "./WorkflowFolder";
import { WorkflowStatusChip } from "./WorkflowStatusChip";
import type { WorkflowListing } from "./workflow-model";

/**
 * The accent and the status green say: press here, you are here, or it is
 * live. What only describes a thing is grey: the workspace's name, what a
 * table is made of, and that a workflow is up to date.
 */
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {} }) }));

const rule = (file: string, selector: string) => {
  const found = cssBlocks(readFileSync(file, "utf8")).filter((block) => block.selector === selector && !block.nested);
  expect(found.length, `${file} ${selector}`).toBe(1);
  return found[0].body;
};
const GREEN = /var\(--(?:on-)?(?:accent|health-ok)/;
const GALLERY = "src/components/gallery.module.css";

describe("a plain fact's look", () => {
  it.each([
    ["the workspace's name", "src/app/(workspace)/layout.module.css", ".instChip"],
    ["the chip every fact starts from", GALLERY, ".chip"],
    ["what a table is made of, in Add layer", "src/components/GeometryBadge.module.css", ".badge"],
  ])("%s: muted words on a raised ground with a border", (_what, file, selector) => {
    const body = rule(file, selector);
    expect(body).toMatch(/background:\s*var\(--bg-raised\)/);
    expect(body).toMatch(/border:\s*1px solid var\(--border\)/);
    expect(body).toMatch(/[^-]color:\s*var\(--fg-muted\)/);
  });

  it("no rule paints a table's kind, or a workflow that is up to date, green", () => {
    for (const file of [GALLERY, "src/components/GeometryBadge.module.css", "src/components/WorkflowStatusChip.module.css"]) {
      const blocks = cssBlocks(readFileSync(file, "utf8"))
        .filter((block) => /\.chipGeo|\.badge|\.stateChip/.test(block.selector) && !block.selector.includes('data-tone="accent"'));
      expect(blocks.length, file).toBeGreaterThan(0);
      for (const block of blocks) expect(block.body, `${file} ${block.selector}`).not.toMatch(GREEN);
    }
  });

  it("a workflow that runs keeps the accent, and so does the chip one presses to see what it wrote", () => {
    expect(rule("src/components/WorkflowStatusChip.module.css", '.stateChip[data-tone="accent"]')).toMatch(/color:\s*var\(--accent\)/);
    expect(rule(GALLERY, ".chipSee")).toMatch(/[^-]color:\s*var\(--accent\)/);
  });
});

describe("the facts as they are drawn", () => {
  const summary = (status: string, count = 0) => ({ status, count, nodes: 2 }) as unknown as WorkflowListing["summary"];
  const table = { name: "stops", geometryColumn: "geom", geometryType: "POINT", source: "upload" } as unknown as DataTable;

  it("Up to date has a tick, and every other state the dot", () => {
    const upToDate = renderToStaticMarkup(<WorkflowStatusChip summary={summary("up_to_date")} />);
    expect(upToDate).toMatch(/<svg[^>]*aria-hidden/);
    expect(upToDate).not.toContain("<i>");
    expect(upToDate).toContain('data-tone="muted"');
    for (const [status, count] of [["never_run", 2], ["empty", 0], ["in_progress", 1], ["failed", 1]] as const) {
      const other = renderToStaticMarkup(<WorkflowStatusChip summary={summary(status, count)} />);
      expect(other, status).toContain("<i>");
      expect(other, status).not.toContain("<svg");
    }
  });

  it("Points is a fact on a card and in Add layer, and See 2 on the card beside it is not", () => {
    expect(renderToStaticMarkup(<GeometryChip table={table} />)).toMatch(/class="[^"]*chipGeo[^"]*"/);
    expect(renderToStaticMarkup(<GeometryBadge table={table} />)).not.toContain("data-spatial");
    const folder = {
      id: "f", name: "Collisions per district", bytes: 1, updatedAt: "2026-12-01T00:00:00.000Z",
      outputs: [table, table], workflow: { summary: summary("up_to_date") },
    } as unknown as DataFolder;
    const card = renderToStaticMarkup(<FolderCard folder={folder} index={0} open={false}
      handlers={{ onToggle: () => {}, onClose: () => {}, onOpenWorkflow: () => {} }} />);
    const at = card.indexOf("See 2");
    expect(at).toBeGreaterThan(0);
    expect(card.slice(card.lastIndexOf("<span", at), at)).toMatch(/class="[^"]*chipSee/);
    expect(card).not.toContain("chipGeo");
  });
});
