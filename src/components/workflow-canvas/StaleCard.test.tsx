import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomHost, type HostElement } from "../testing/dom-host";
import type { LastChange } from "../sharing/LastChanged";
import { StaleCard } from "./StaleCard";
import type { UnsavedChange } from "./unsaved-changes";
import { WorkflowDocument } from "./workflow-document";
import { WorkflowFactsProvider, type WorkflowFacts } from "./workflow-facts";
import { CanvasRecoveryContext } from "./WorkflowRecovery";

/**
 * After a save was refused: who saved, what is not saved, and the question
 * before a reload drops it. The page keeps everything until the reload has
 * the newest version in hand.
 */

const CHANGES: UnsavedChange[] = [
  { id: "a", kind: "step", name: "Join by key", facts: ["Moved.", "Added district to the columns to bring over."] },
  { id: "n", kind: "note", name: "Note “Why”", facts: ["New text."], copy: "Why: the rates" },
];
const by = (name: string, sqlName: string, lastChangedAt = "2026-12-29T10:00:00.000Z"): LastChange => ({ lastChangedAt, lastChangedBy: { name, sqlName } });

let host: ReturnType<typeof installDomHost>, container: HostElement, root: ReturnType<typeof createRoot>;
let recover: ReturnType<typeof vi.fn<() => Promise<void>>>, askLater: ReturnType<typeof vi.fn<() => void>>, document: WorkflowDocument;
beforeEach(() => {
  host = installDomHost();
  container = host.document.createElement("div");
  host.document.body.appendChild(container);
  root = createRoot(container as unknown as Element);
  recover = vi.fn(async () => {}); askLater = vi.fn();
  document = new WorkflowDocument("w");
  document.recipe = { ...by("Lena Roth", "lena_roth", "2026-12-29T09:00:00.000Z") } as never;
  document.halt();
});
afterEach(() => { act(() => root.unmount()); host.uninstall(); vi.unstubAllGlobals(); });

async function show(later: LastChange | null | undefined, changes = CHANGES) {
  const facts: WorkflowFacts = { id: "w", name: "Weekly", owner: null, reader: "mara_vogel", ownerDeactivated: false, operations: [], drafts: null, newName: null, later, askLater };
  await act(async () => {
    root.render(<CanvasRecoveryContext.Provider value={{ document, recover }}><WorkflowFactsProvider value={facts}><StaleCard changes={changes} /></WorkflowFactsProvider></CanvasRecoveryContext.Provider>);
  });
  // The spoken words follow a beat after the card.
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); });
}
const card = () => container.querySelector("[data-state-card]")!;
const button = (label: string) => container.querySelectorAll("button").find((b) => b.textContent.trim() === label);
const press = (label: string) => act(async () => { button(label)!.click(); await new Promise((resolve) => setTimeout(resolve, 5)); });

describe("who saved the newer version", () => {
  it.each([
    ["somebody else", by("Jonas Weber", "jonas_weber"), "Jonas saved a newer version of this workflow", "You get the version Jonas saved."],
    ["the reader, elsewhere", by("Mara Vogel", "mara_vogel"), "You saved a newer version of this workflow somewhere else", "You get the version you saved somewhere else."],
    ["a deleted account", { lastChangedAt: "2026-12-29T10:00:00.000Z", lastChangedBy: { deleted: true } } as LastChange, "A newer version of this workflow was saved", "You get the saved version."],
    ["nobody known", null, "A newer version of this workflow was saved", "You get the saved version."],
    ["nobody since: a run took an edit in", by("Lena Roth", "lena_roth", "2026-12-29T09:00:00.000Z"), "A newer version of this workflow was saved", "You get the saved version."],
  ])("names %s", async (_name, later, title, version) => {
    await show(later);
    expect(card().textContent).toContain(title);
    expect(card().textContent).toContain("Your changes to Join by key and the note are not saved. They are still here, marked unsaved.");
    await press("Reload…");
    expect(card().textContent).toContain(`Reload and drop your changes?${version} You lose:`);
  });

  it("asks again who saved last as the question opens, and names a third person", async () => {
    await show(by("Jonas Weber", "jonas_weber"));
    expect(askLater).not.toHaveBeenCalled();
    await press("Reload…");
    expect(askLater).toHaveBeenCalledOnce();
    await show(by("Ilse Brandt", "ilse_brandt"));
    expect(card().textContent).toContain("You get the version Ilse saved.");
  });
});

describe("the question before a reload", () => {
  it("lists each change, copies typed text, and keeps everything on Not now", async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    await show(by("Jonas Weber", "jonas_weber"));
    await press("Reload…");
    const rows = card().querySelectorAll("li").map((row) => row.textContent.trim());
    expect(rows).toEqual(["Join by keyMoved. Added district to the columns to bring over.", "Note “Why”New text. Copy text"]);
    await press("Copy text");
    expect(writeText).toHaveBeenCalledWith("Why: the rates");
    expect(button("Copied")).toBeDefined();
    await press("Not now");
    expect(card().textContent).toContain("Jonas saved a newer version of this workflow");
    expect(recover).not.toHaveBeenCalled();
  });

  it("says so where the browser refuses to copy", async () => {
    vi.stubGlobal("navigator", {});
    await show(null);
    await press("Reload…"); await press("Copy text");
    expect(button("Couldn’t copy")).toBeDefined();
  });

  it("takes the focus and gives it back", async () => {
    await show(null);
    await press("Reload…");
    expect(host.document.activeElement).toBe(card());
    await press("Not now");
    expect(host.document.activeElement).toBe(button("Reload…"));
  });

  it("reloads at once when there is nothing to lose", async () => {
    await show(by("Jonas Weber", "jonas_weber"), []);
    expect(card().textContent).toContain("Your last change is not saved.");
    expect(button("Reload…")).toBeUndefined();
    await press("Reload");
    expect(recover).toHaveBeenCalledOnce();
  });

  it("keeps the changes when the reload fails, and tries again", async () => {
    recover.mockRejectedValueOnce(new Error("Couldn't read the workflow."));
    await show(null);
    await press("Reload…"); await press("Drop my changes and reload");
    expect(card().getAttribute("data-tone")).toBe("red");
    expect(card().textContent).toContain("Couldn’t reloadCheck your connection, then try again. Your changes are still here.");
    await press("Try again");
    expect(recover).toHaveBeenCalledTimes(2);
  });

  it("asks to copy first where the page itself reloads, since the person may no longer edit", async () => {
    document.halt({ kind: "ended" });
    await show(null);
    expect(card().textContent).toContain("You can no longer edit this workflow");
    await press("Reload…");
    expect(card().textContent).toContain("Copy what you want to keep. You lose:");
  });
});

it("says of a refused run that it did not start, and of a change only where there is one", async () => {
  document = new WorkflowDocument("w");
  document.halt({ kind: "gone" }, "run");
  await show(null, []);
  expect(card().textContent).toBe("This workflow is no longer availableThe run didn’t start.Go to Workflows");
  await show(null);
  expect(card().textContent).toContain("The run didn’t start. Your changes to Join by key and the note are not saved. They are still here, marked unsaved.");
});

it("is read out once, when it is known who saved", async () => {
  const polite = () => container.querySelectorAll("[data-state-news]")[0].textContent;
  await show(undefined);
  expect(polite()).toBe("");
  await show(by("Jonas Weber", "jonas_weber"));
  const said = "Jonas saved a newer version of this workflow. Your changes to Join by key and the note are not saved. They are still here, marked unsaved.";
  expect(polite()).toBe(said);
  await show(by("Jonas Weber", "jonas_weber"), CHANGES.slice(0, 1));
  expect(polite()).toBe(said);
});
