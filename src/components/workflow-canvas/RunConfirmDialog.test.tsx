import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { RunConfirmDialog, type PlanRow } from "./RunConfirmDialog";
import type { RunPlan } from "./use-workflow-run";

vi.mock("../ui/Dialog", () => ({ Dialog: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));

const row = (label: string, current = false): PlanRow => ({ id: label, label, dataset: label.toLowerCase(), current });
const said = (rows: PlanRow[]) => {
  const html = renderToStaticMarkup(<RunConfirmDialog plan={{ kind: "wide" } as unknown as RunPlan} from={null} rows={rows} notice={null} busy={false} onConfirm={() => {}} onClose={() => {}} />);
  return { html, head: html.match(/<small>(.*?)<\/small>/)![1].trim() };
};

describe("what a wide run says before it starts", () => {
  it("speaks of one node as one", () => {
    expect(said([row("Buffer")]).head).toBe("1 node runs.");
    expect(said([row("Buffer", true)]).head).toBe("1 node runs. Buffer is up to date and runs again.");
  });

  it("names the order for several, and which of them are up to date", () => {
    expect(said([row("Buffer"), row("Clip")]).head).toBe("2 nodes run in this order.");
    expect(said([row("Buffer", true), row("Clip", true), row("Join")]).head).toBe("3 nodes run in this order. Buffer, Clip are up to date and run again.");
  });

  it("draws the way to each dataset as an icon that a screen reader passes over", () => {
    const { html } = said([row("Buffer")]);
    expect(html.match(/<svg[^>]*aria-hidden="true"/g)).toHaveLength(2);
    expect(html).not.toContain("→");
  });
});
