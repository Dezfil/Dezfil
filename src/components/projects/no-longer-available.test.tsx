import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { closePrivateState, openPrivateState } from "../auth/private-state";
import { SignedIn } from "../sharing/signed-in";
import { installDomHost } from "../testing/dom-host";
import { AddItemsDialog } from "./AddItemsDialog";
import { AddToProjectDialog } from "./AddToProjectDialog";

/** A project or a thing goes while a window about adding is open. The window
 * says what is no longer available, that nothing was added, and how to go on;
 * a project that was deleted and one that is no longer shared read the same. */

vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
const PROJECTS = [
  { id: "mine", name: "Quay survey", mapCount: 1, tableCount: 0, role: "owner" },
  { id: "other", name: "Harbour", mapCount: 0, tableCount: 0, role: "owner" },
];
vi.mock("../shell/use-project-name", () => ({ invalidateProjects: vi.fn(), useProjectFacts: () => new Map(PROJECTS.map((project) => [project.id, project])) }));

const me = { name: "Bo Lindqvist", sqlName: "bo" };
const NOT_FOUND = () => Response.json({ error: { code: "not_found", message: "The requested resource was not found." } }, { status: 404 });
let gone: Set<string>, host: ReturnType<typeof installDomHost>, root: ReturnType<typeof createRoot>;
beforeEach(() => {
  gone = new Set();
  closePrivateState(); openPrivateState("bo");
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const method = init?.method ?? "GET", [, id] = /^\/api\/projects\/(\w+)/.exec(input) ?? [];
    if (method === "PATCH") return NOT_FOUND();
    if (id && gone.has(id)) return NOT_FOUND();
    if (input === "/api/projects") return Response.json(PROJECTS.filter((project) => !gone.has(project.id)));
    if (input.endsWith("/people")) return Response.json({ people: [{ ...me, role: "owner", deactivated: false }] });
    if (input.startsWith("/api/recipes?")) return Response.json({ recipes: [] });
    if (input.endsWith("/dependencies")) return Response.json({ datasets: [] });
    if (id) return Response.json(PROJECTS.find((project) => project.id === id));
    throw new Error(`unexpected ${method} ${input}`);
  }));
  host = installDomHost();
  root = createRoot(host.document.body.appendChild(host.document.createElement("div")) as unknown as Element);
});
afterEach(() => { act(() => root.unmount()); host.uninstall(); vi.unstubAllGlobals(); });

const all = (selector: string) => host.document.querySelectorAll(selector);
const settle = async () => { for (let i = 0; i < 5; i++) await act(async () => { await new Promise((done) => setTimeout(done, 0)); }); };
async function pick(name: string, type: string) {
  const input = all("label").find((label) => label.textContent.includes(name))!.querySelector(`input[type="${type}"]`)!;
  const props = (input as unknown as Record<string, { onChange: (event: unknown) => void }>)[Object.keys(input).find((key) => key.startsWith("__reactProps$"))!];
  await act(async () => props.onChange({ target: { checked: true } }));
  await settle();
}
const confirm = async () => { await act(async () => host.document.querySelector('button[data-variant="primary"]')!.click()); await settle(); };
const alert = () => host.document.querySelector('[role="alert"]')!;
const said = () => alert().querySelector("p")!.textContent;

async function addTo() {
  await act(async () => root.render(<SignedIn account={me}>
    <AddToProjectDialog subject={{ kind: "map", id: "m", name: "Stations", editRevision: "seen", projectId: null }} onClose={() => {}} onDone={() => {}} onWithdrawn={() => {}} />
  </SignedIn>));
  await settle();
  await pick("Harbour", "radio");
}
const destinations = () => all('input[name="add-destination"]').map((radio) => radio.parentElement!.textContent).filter((text) => /Quay|Harbour/.test(text)).length;

it("says that the picked project is no longer available, and offers the ones that are", async () => {
  await addTo();
  expect(destinations()).toBe(2);
  gone.add("other");
  await confirm();
  expect(said()).toBe("This project is no longer available. Nothing was added. Choose another one.");
  expect(destinations()).toBe(1);
  expect(host.document.body.textContent).not.toContain("requested resource");
});

it("says that a thing is no longer available where the project still is", async () => {
  await addTo();
  await confirm();
  expect(said()).toBe("Something you wanted to add is no longer available. Nothing was added.");
  expect(destinations()).toBe(2);
});

async function addFrom() {
  const maps = [{ id: "m", name: "Stations", projectId: null, owner: me, editRevision: "seen", layerCount: 0 }];
  await act(async () => root.render(<SignedIn account={me}>
    <AddItemsDialog projectId="mine" projectName="Quay survey" names={new Map()} members={{ workflows: new Set(), tables: new Set() }}
      catalogue={{ status: "ready", value: { maps, workflows: [], tables: [] } as never }} onRetryCatalogue={() => {}} onClose={() => {}} onDone={() => {}} />
  </SignedIn>));
  await settle();
  await pick("Stations", "checkbox");
}
it("leads from the page of a project that is gone back to the projects", async () => {
  await addFrom();
  gone.add("mine");
  await confirm();
  expect(said()).toBe("This project is no longer available. Nothing was added.");
  expect(alert().querySelectorAll("a").map((a) => [a.textContent, a.getAttribute("href")])).toEqual([["Go to Projects", "/projects"]]);
});
