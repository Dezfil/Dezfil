import { act } from "react";
import { createRoot } from "react-dom/client";
import { setImmediate } from "node:timers/promises";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { installDomHost, type HostElement } from "../testing/dom-host";
import { wire, type Wire } from "./fetch-wire";
import { StandingState } from "./StandingState";
import { ViewOnly } from "./view-only";
import { WorkflowFactsProvider, type WorkflowFacts } from "./workflow-facts";

/** The way from a canvas nobody here can change to a copy one can, and the
 * card about a deactivated owner that makes room once it was read. */

const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

let host: ReturnType<typeof installDomHost>, container: HostElement, root: ReturnType<typeof createRoot>, w: Wire;
beforeEach(() => {
  push.mockClear(); w = wire(); vi.stubGlobal("fetch", w.fetch);
  host = installDomHost(); container = host.document.createElement("div"); host.document.body.appendChild(container);
  root = createRoot(container as unknown as Element);
});
afterEach(() => { act(() => root.unmount()); host.uninstall(); vi.unstubAllGlobals(); });
const flush = (work: () => void) => act(async () => { work(); await setImmediate(); });
async function show(ownerDeactivated = false) {
  const facts: WorkflowFacts = { id: "w 1", name: "Weekly", owner: { name: "Ilse Brandt", sqlName: "ilse_brandt" }, reader: "mara_vogel", ownerDeactivated, operations: [], drafts: null, newName: null, later: undefined, askLater: () => {} };
  await flush(() => root.render(<ViewOnly value><WorkflowFactsProvider value={facts}><StandingState /></WorkflowFactsProvider></ViewOnly>));
}
const button = (label: string) => container.querySelectorAll("button").find((b) => b.textContent.trim() === label || b.getAttribute("aria-label") === label)!;
const copies = () => w.calls.filter((call) => call.method === "POST" && call.path === "/api/recipes/w 1/duplicate");

it("makes one copy and opens it", async () => {
  await show();
  await flush(() => button("Make a copy").click());
  expect(button("Make a copy").disabled).toBe(true);
  await flush(() => copies()[0].ok({ recipe: { id: "copy" } }));
  expect(push).toHaveBeenCalledWith("/workflows/copy");
  // On the way out it still cannot be pressed again.
  expect(button("Make a copy").disabled).toBe(true);
  expect(copies()).toHaveLength(1);
});

it.each([
  ["the server's reason", (call: Wire["calls"][number]) => call.refuse(507, "storage_full", "There is no room left."), "There is no room left."],
  ["that no answer came", (call: Wire["calls"][number]) => call.cut(), "The server did not answer. Check your connection, then try again."],
])("says %s when there is no copy, and tries again", async (_name, answer, reason) => {
  await show();
  await flush(() => button("Make a copy").click());
  await flush(() => answer(copies()[0]));
  expect(container.querySelector("[data-copy-failed]")!.textContent).toBe(`Couldn’t make a copy${reason}Try again`);
  expect(push).not.toHaveBeenCalled();
  await flush(() => button("Try again").click());
  expect(copies()).toHaveLength(2);
  expect(container.querySelector("[data-copy-failed]")).toBeNull();
});

it("says that the workflow is no longer available, without which of the reasons, and leads back instead of trying again", async () => {
  await show();
  await flush(() => button("Make a copy").click());
  await flush(() => copies()[0].refuse(404, "not_found", "The requested resource was not found."));
  const card = container.querySelector("[data-copy-failed]")!;
  expect(card.textContent).toBe("This workflow is no longer availableNo copy was made.Go to Workflows");
  await flush(() => button("Go to Workflows").click());
  expect(push).toHaveBeenCalledWith("/workflows");
});

it("leaves its chip when the card about a deactivated owner is closed", async () => {
  await show(true);
  expect(container.querySelector("[data-state-card]")!.textContent).toContain("Ilse’s account is deactivated");
  await flush(() => button("Close").click());
  expect(container.querySelector("[data-state-card]")).toBeNull();
  expect(container.querySelector("[data-state-chip]")!.textContent).toBe("Read-only for nowMake a copy");
});
