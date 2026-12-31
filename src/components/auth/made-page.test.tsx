import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AddToMapDialog } from "../AddToMapDialog";
import { NewWorkflowDialog } from "../NewWorkflowDialog";
import { mountForm } from "../testing/field-host";
import { takeTraversals } from "./kept-traversals";
import { watchSaves } from "./open-saves";

/**
 * A workflow or a map that is made and opened from a page on which something
 * typed is not saved: the question comes first, and whoever stays has made
 * nothing and can go on in the window.
 */

const router = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("../MapStrip", () => ({ MapStrip: () => null }));

const closed = vi.fn();
const DOORS = [
  { what: "a new workflow", action: "Create", window: <NewWorkflowDialog projectId="p" onClose={closed} />, made: ["/api/recipes"], opens: "/workflows/w" },
  { what: "a new map for a result", action: "New mapStart a blank map with this layer", window: <AddToMapDialog subject={{ sql: "SELECT 1", name: "Result", label: "Result" }} onClose={closed} />,
    made: ["/api/maps", "/api/maps/m/layers"], opens: "/maps/m?layer=l" },
];

let page: ReturnType<typeof mountForm>;
let made: string[];
let refused: boolean;
let letGo: () => void;
beforeEach(() => {
  made = [];
  refused = true;
  letGo = watchSaves({ open: () => false, refused: () => refused });
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method !== "POST") return Response.json([]);
    made.push(url);
    return Response.json(url === "/api/recipes" ? { recipe: { id: "w" } } : { id: url === "/api/maps" ? "m" : "l", editRevision: "1" });
  }));
  router.push.mockReset(); closed.mockReset();
  page = mountForm();
});
afterEach(() => {
  page.unmount();
  letGo();
  vi.unstubAllGlobals();
});
const question = () => page.all('[role="dialog"]').find((each) => each.getAttribute("aria-label") === "Unsaved changes");

describe.each(DOORS)("$what", ({ action, window: opened, made: all, opens }) => {
  const press = async (text: string) => { await page.press(page.button(text)); await page.settle(); };
  beforeEach(async () => { await page.render(opened); await page.settle(); });

  it("is made and opened at once with nothing unsaved on the page", async () => {
    refused = false;
    await press(action);
    expect([question(), made, router.push.mock.calls]).toEqual([undefined, all, [[opens]]]);
  });

  it("is not made before the question about what is not saved, and staying leaves the window as it was", async () => {
    await press(action);
    expect([question()?.textContent.includes("What you typed on this page is not saved."), made]).toEqual([true, []]);
    await press("Keep editing");
    expect([question(), made, page.button(action).disabled, page.button("Cancel").disabled]).toEqual([undefined, [], false, false]);
    await press("Cancel");
    expect(closed).toHaveBeenCalledOnce();
  });

  it("is not made before the question either while a change waits for a server that does not answer", async () => {
    refused = false;
    const answered = takeTraversals(() => true, vi.fn());
    await press(action);
    expect([question()?.textContent.includes("Your last change on this page is not saved yet."), made]).toEqual([true, []]);
    await press("Keep editing");
    expect([question(), made]).toEqual([undefined, []]);
    answered();
    await press(action);
    expect([question(), made, router.push.mock.calls]).toEqual([undefined, all, [[opens]]]);
  });

  it("is made and opened, and asked about once, where the text may go", async () => {
    await press(action);
    await press("Discard changes");
    expect([question(), made, router.push.mock.calls]).toEqual([undefined, all, [[opens]]]);
  });

  it("does not hold the window where a text is refused while it is made and the person stays", async () => {
    refused = false;
    const answer = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation((...call) => { refused = true; return answer(...call); });
    await press(action);
    expect([made, router.push.mock.calls.length]).toEqual([all, 0]);
    await press("Keep editing");
    expect([question(), router.push.mock.calls.length, closed.mock.calls.length]).toEqual([undefined, 0, 1]);
  });
});
