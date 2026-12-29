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
const close = vi.fn(), remove = vi.fn();
beforeEach(() => {
  host = installDomHost();
  const container = host.document.createElement("div");
  host.document.body.appendChild(container);
  root = createRoot(container as unknown as Element);
  close.mockClear();
  remove.mockClear();
});
afterEach(() => { act(() => root.unmount()); host.uninstall(); });

const person = (name: string, role: ProjectPersonWire["role"]): ProjectPersonWire => ({ name, sqlName: name, role, deactivated: false });
const show = (people: ProjectPersonWire[] | undefined, deleting = false) => act(async () => {
  read.people = people;
  root.render(<DeleteProjectDialog projectId="P" projectName="Survey" deleting={deleting} onClose={close} onDelete={remove} />);
});
const text = () => host.document.querySelector("small")!.textContent;
const button = (words: string) => host.document.querySelectorAll("button").find((b) => b.textContent === words)!;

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

it("deletes on the red button, and holds both while that runs", async () => {
  await show([person("Lena", "owner")]);
  await act(async () => { button("Delete project").click(); });
  expect(remove).toHaveBeenCalledTimes(1);
  await act(async () => { button("Cancel").click(); });
  expect(close).toHaveBeenCalledTimes(1);
  await show([person("Lena", "owner")], true);
  expect(button("Cancel").disabled).toBe(true);
});
