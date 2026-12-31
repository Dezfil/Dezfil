import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ProjectPersonWire } from "../sharing/people";
import { installDomHost } from "../testing/dom-host";
import { DeleteProjectDialog } from "./DeleteProjectDialog";

const read = vi.hoisted(() => ({ people: undefined as unknown }));
vi.mock("../sharing/use-project-people", async (original) => ({
  ...await original<typeof import("../sharing/use-project-people")>(),
  useProjectPeopleNow: () => new Map([["P", read.people ? { status: "ready", people: read.people } : { status: "loading" }]]),
}));

let host: ReturnType<typeof installDomHost>, root: ReturnType<typeof createRoot>;
const close = vi.fn(), gone = vi.fn();
const invalidated = vi.hoisted(() => vi.fn());
vi.mock("../shell/use-project-name", () => ({ invalidateProjects: invalidated }));
let sent: string[], reply: (response: Response) => void;
beforeEach(() => {
  host = installDomHost();
  const container = host.document.createElement("div");
  host.document.body.appendChild(container);
  root = createRoot(container as unknown as Element);
  for (const each of [close, gone, invalidated]) each.mockClear();
  sent = [];
  vi.stubGlobal("fetch", vi.fn((url: string, init?: RequestInit) => {
    sent.push(`${init?.method} ${url}`);
    return new Promise<Response>((resolve) => { reply = resolve; });
  }));
});
afterEach(() => { act(() => root.unmount()); host.uninstall(); vi.unstubAllGlobals(); });

const person = (name: string, role: ProjectPersonWire["role"]): ProjectPersonWire => ({ name, sqlName: name, role, deactivated: false });
const show = (people: ProjectPersonWire[] | undefined) => act(async () => {
  read.people = people;
  root.render(<DeleteProjectDialog projectId="P" projectName="Survey" onClose={close} onDeleted={gone} />);
});
const text = () => host.document.querySelector("small")!.textContent;
const button = (words: string) => host.document.querySelectorAll("button").find((b) => b.textContent === words)!;

const press = (words: string) => act(async () => { button(words).click(); });
const answer = (response: Response) => act(async () => { reply(response); await new Promise((r) => setTimeout(r, 0)); });

const STAYS = "Only the project goes. Every map, workflow and dataset in it stays with its owner. Datasets that are also in another project stay there.";

it("begins with who loses access, and with nothing of the kind on a project nobody shares", async () => {
  await show(undefined);
  expect(text()).toBe(`People it is shared with lose access to it. ${STAYS}`);
  await show([person("Lena", "owner"), person("Jonas Weber", "editor"), person("Mara Klein", "viewer")]);
  expect(host.document.querySelector("small")!.querySelector("b")?.textContent).toBe("Jonas Weber and Mara Klein");
  expect(text()).toBe(`Jonas Weber and Mara Klein lose access to it. ${STAYS}`);
  await show([person("Lena", "owner")]);
  expect(text()).toBe(STAYS);
});

it("deletes on the red button, holds both while that runs, and keeps the question with the reason when it is refused", async () => {
  await show([person("Lena", "owner")]);
  await press("Cancel");
  expect(close).toHaveBeenCalledTimes(1);
  await press("Delete project");
  await press("Delete project");
  expect([sent, button("Cancel").disabled]).toEqual([["DELETE /api/projects/P"], true]);
  await answer(Response.json({ error: { code: "internal", message: "Not now." } }, { status: 500 }));
  expect([host.document.querySelector('[role="alert"]')?.textContent, gone.mock.calls.length, invalidated.mock.calls.length]).toEqual(["Not now.", 0, 0]);
  await press("Delete project");
  await answer(new Response(null, { status: 204 }));
  expect([sent.length, gone.mock.calls.length, invalidated.mock.calls.length]).toEqual([2, 1, 1]);
});
