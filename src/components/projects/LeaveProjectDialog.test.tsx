import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { HostEvent, installDomHost } from "../testing/dom-host";
import { SignedIn } from "../sharing/signed-in";
import { LeaveProjectDialog } from "./LeaveProjectDialog";
import { ownPages } from "./leaving";

vi.mock("../shell/use-project-name", () => ({ invalidateProjects: vi.fn() }));
let host: ReturnType<typeof installDomHost>, root: ReturnType<typeof createRoot>;
const done = vi.fn();
let fetcher: ReturnType<typeof vi.fn>;
beforeEach(() => {
  host = installDomHost();
  const container = host.document.createElement("div");
  host.document.body.appendChild(container);
  root = createRoot(container as unknown as Element);
  done.mockClear();
  fetcher = vi.fn(async () => Response.json({ left: true }));
  vi.stubGlobal("fetch", fetcher);
});
afterEach(() => { act(() => root.unmount()); host.uninstall(); vi.unstubAllGlobals(); });
const mine = { projectId: "P", owner: { sqlName: "me" } };
const lenas = [{ owner: { name: "Lena Vogel", sqlName: "lena" }, projectIds: ["P"] }];
function Harness({ ownsWork, tables }: { ownsWork: boolean; tables: typeof lenas }) {
  const [open, setOpen] = useState(false);
  return <SignedIn account={{ name: "Me", sqlName: "me" }}><button onClick={() => setOpen(true)}>Opener</button>{open && <LeaveProjectDialog
    projectId="P" projectName="Survey" own={ownPages({ maps: ownsWork ? [mine] : [], workflows: [], tables: [] }, "P", "me")}
    tables={tables} onClose={() => setOpen(false)} onDone={done} />}</SignedIn>;
}
const button = (text: string) => host.document.querySelectorAll("button").find(b => b.textContent === text)!;
const click = async (text: string) => act(async () => { button(text).click(); });
const dialog = () => host.document.querySelector('[role="dialog"]');
async function open(ownsWork = true, tables: typeof lenas = []) {
  await act(async () => root.render(<Harness ownsWork={ownsWork} tables={tables} />));
  button("Opener").focus();
  await click("Opener");
}
it.each([false, true])("names retained filing only when there is owned work (%s)", async owns => {
  await open(owns);
  expect(dialog()?.textContent).toContain("You will no longer see this project or work you could access only through it. Its owner can add you again.");
  expect(dialog()?.textContent.includes("What you created here stays yours and stays in the project. You still find it in your own lists.")).toBe(owns);
  expect(button("Leave project").getAttribute("data-variant")).toBe("danger");
  expect(fetcher).not.toHaveBeenCalled();
});
it.each(["Cancel", "Escape"])("%s makes no request and restores the opener", async action => {
  await open();
  expect(host.document.activeElement).toBe(dialog());
  if (action === "Cancel") await click(action);
  else await act(async () => host.document.dispatchEvent(Object.assign(new HostEvent("keydown", { bubbles: true, cancelable: true }), { key: "Escape" })));
  expect(dialog()).toBeNull();
  expect(host.document.activeElement).toBe(button("Opener"));
  expect(fetcher).not.toHaveBeenCalled();
  expect(done).not.toHaveBeenCalled();
});
it("keeps a refusal in the dialog and never reports departure", async () => {
  fetcher.mockResolvedValue(Response.json({ error: { code: "project_owner_cannot_leave", message: "The project's owner cannot leave." } }, { status: 409 }));
  await open(); await click("Leave project");
  expect(dialog()?.querySelector('[role="alert"]')?.textContent).toBe("You’re still in Survey. The project's owner cannot leave.");
  expect(done).not.toHaveBeenCalled();
});
it("says when nobody can tell, and lets one try again", async () => {
  fetcher.mockRejectedValue(new TypeError("Failed to fetch"));
  await open(); await click("Leave project");
  expect(dialog()?.querySelector('[role="alert"]')?.textContent).toBe("Couldn’t confirm that you left. Check your connection, then try again.");
  fetcher.mockResolvedValue(Response.json({ left: true }));
  await click("Leave project");
  expect(done).toHaveBeenCalledTimes(1);
});
it("names what of one's own loses data, without holding up the button", async () => {
  let release!: (response: Response) => void;
  fetcher.mockImplementation(async (url: string) => {
    if (url === "/api/maps") return Response.json([{ ...mine, id: "m", name: "Bike lane gaps", layerCount: 1 }]);
    if (url.startsWith("/api/recipes?")) return Response.json({ recipes: [] });
    if (url === "/api/maps/m/dependencies") return new Promise<Response>((resolve) => { release = resolve; });
    return Response.json({ left: true });
  });
  await open(true, lenas);
  const cost = () => dialog()!.querySelector("[data-losing]")!;
  expect(cost().getAttribute("aria-live")).toBe("polite");
  expect(cost().textContent).toBe("");
  expect(button("Leave project").disabled).toBe(false);
  await act(async () => { release(Response.json({ datasets: [{ owned: false, projectIds: ["P"], producer: null }] })); await new Promise((r) => setTimeout(r, 0)); });
  expect(cost().textContent).toBe("Bike lane gaps uses data that only this project shares with you, so you will lose it there.");
  expect(cost().querySelector("b")?.textContent).toBe("Bike lane gaps");
});
it("holds cancellation and duplicate submission while departure is pending", async () => {
  let release!: (response: Response) => void;
  fetcher.mockReturnValue(new Promise<Response>(resolve => { release = resolve; }));
  await open(); await click("Leave project"); await click("Leave project");
  expect(button("Cancel").disabled).toBe(true);
  await act(async () => host.document.dispatchEvent(Object.assign(new HostEvent("keydown", { bubbles: true, cancelable: true }), { key: "Escape" })));
  expect(dialog()).not.toBeNull(); expect(fetcher).toHaveBeenCalledTimes(1);
  expect(fetcher).toHaveBeenCalledWith("/api/projects/P/leave", { method: "POST" });
  await act(async () => release(Response.json({ left: true })));
  expect(done).toHaveBeenCalledExactlyOnceWith({
    text: "You left Survey. Your own work stays in it, and you still find it in Maps.", open: { label: "Open Maps", href: "/maps" },
  });
});
