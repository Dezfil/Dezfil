import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { closePrivateState, openPrivateState } from "./auth/private-state";
import { SignedIn } from "./sharing/signed-in";
import type { DataTable } from "./api";
import { HostEvent, installDomHost, type HostElement } from "./testing/dom-host";
import type { UploadTransport } from "./upload-queue";

/**
 * A file dropped on the Data page is sent once, whether it lands on the Add
 * data dialog's box or beside it. The page, the dialog, the box and the queue
 * are the real ones; the transport is a stand-in that writes down what it is
 * handed and answers only when told to, so the batch stays open to be counted.
 */

const sent = vi.hoisted(() => ({ names: [] as string[], into: [] as (string | null)[], by: [] as (string | null)[], answer: [] as (() => void)[] }));
const page = vi.hoisted(() => ({ scope: { kind: "all" } as { kind: "all" } | { kind: "project"; id: string } }));
vi.mock("./upload-transport", () => ({
  xhrTransport: (file: File, handlers: Parameters<UploadTransport>[1], { projectId, accountId }: Parameters<UploadTransport>[2]) => {
    sent.names.push(file.name);
    sent.into.push(projectId);
    sent.by.push(accountId);
    sent.answer.push(() => handlers.imported([{ id: file.name, name: file.name, geometryColumn: "geom" } as DataTable], []));
  },
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => "/data" }));
vi.mock("./use-view-prefs", async (original) => ({
  ...(await original<typeof import("./use-view-prefs")>()),
  useViewPrefs: () => ({ view: "grid", sort: "updated", settled: true, setView: vi.fn(), setSort: vi.fn() }),
}));
vi.mock("./scope/use-scope", () => ({ useProjectScope: () => ({ scope: page.scope, setScope: vi.fn() }) }));
vi.mock("./scope/use-scope-world", () => ({
  useScopeWorld: () => ({ state: { status: "ready", value: { projects: [], all: [], scoped: [] } }, known: { projects: [], all: [], scoped: [] }, retry: vi.fn(), mutate: vi.fn(), refresh: vi.fn() }),
}));
vi.mock("./scope/ScopeFilter", () => ({ ScopeFilter: () => null }));
vi.mock("./use-async-collection", () => ({
  useAsyncCollection: () => ({ state: { status: "ready", value: [] }, retry: vi.fn(), mutate: vi.fn(), replace: vi.fn() }),
}));
vi.mock("./use-grid-columns", () => ({ useGridColumns: () => null }));
vi.mock("./use-instance-rules", async (original) => ({
  ...(await original<typeof import("./use-instance-rules")>()),
  useStorageFullLine: () => null,
}));
vi.mock("./shell/use-project-name", () => ({ useProjectName: () => null }));
vi.mock("./OverturePane", () => ({ OverturePane: () => null }));
vi.mock("./OsmPane", () => ({ OsmPane: () => null }));
vi.mock("./connections/PostgisPane", () => ({ PostgisPane: () => null }));
vi.mock("./projects/AddToProjectDialog", () => ({ AddToProjectDialog: () => null }));
vi.mock("./AddToMapDialog", async (original) => ({ ...(await original<typeof import("./AddToMapDialog")>()), AddToMapDialog: () => null }));
vi.mock("./shell/PlainCrumbTail", () => ({ PlainCrumbTail: () => null }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
}));

let host: ReturnType<typeof installDomHost>;
let container: HostElement;
let root: ReturnType<typeof createRoot>;
beforeEach(async () => {
  Object.assign(sent, { names: [], into: [], by: [], answer: [] });
  page.scope = { kind: "all" };
  openPrivateState("ada");
  host = installDomHost();
  Object.assign(host.window, { setTimeout, clearTimeout });
  container = host.document.createElement("div");
  host.document.body.appendChild(container);
  root = createRoot(container as unknown as Element);
  await look();
});
/** The page as its address says: under one project, or under all. */
async function look(scope = page.scope) {
  page.scope = scope;
  const { TablesScreen } = await import("./TablesScreen");
  await act(async () => {
    root.render(<SignedIn account={{ name: "Ada Okafor", sqlName: "ada" }}><TablesScreen key="page" /></SignedIn>);
    await new Promise((r) => setTimeout(r, 0));
  });
}
afterEach(() => {
  act(() => root.unmount());
  host.uninstall();
});

const file = (name: string) => new File(["a,b\n1,2\n"], name);
/** What a browser hands a drop: the files, and beside each its entry in the dropped tree. */
const transfer = (files: File[], entries: unknown[] = []) => ({
  types: ["Files"],
  files,
  items: files.map((one, i) => ({
    kind: "file",
    getAsFile: () => one,
    webkitGetAsEntry: () => entries[i] ?? { isFile: true, isDirectory: false, name: one.name },
  })),
});
const drop = (target: HostElement, data: ReturnType<typeof transfer>) =>
  act(async () => {
    target.dispatchEvent(Object.assign(new HostEvent("drop", { bubbles: true, cancelable: true }), { dataTransfer: data }));
    await new Promise((r) => setTimeout(r, 20));
  });
const openDialog = () => act(async () => container.querySelectorAll("button").find((b) => b.textContent?.includes("Add data"))!.click());
const box = () => host.document.querySelector('[aria-label="Upload data files"]')!;
const heading = () => container.querySelector("h1")!;
/** The files the page has taken, sent or waiting, as the dialog's queue counts them. */
const taken = () => box().textContent.match(/\((\d+) of (\d+)\)/)?.[2] ?? "none";

it.each([
  ["one file", ["roads.csv"]],
  ["three files", ["roads.csv", "wells.csv", "trees.csv"]],
])("takes %s dropped on the box once each", async (_, names) => {
  await openDialog();
  await drop(box(), transfer(names.map(file)));
  expect(taken()).toBe(String(names.length));
  expect(sent.names).toEqual([names[0]]);
});

it("takes files dropped beside the box, with the dialog open and closed", async () => {
  await drop(heading(), transfer([file("roads.csv")]));
  expect(taken()).toBe("1");
  await drop(host.document.querySelector('[aria-label="Data sources"]')!, transfer([file("wells.csv")]));
  expect(taken()).toBe("2");
  await drop(heading(), transfer([file("trees.csv")]));
  expect(taken()).toBe("3");
});

/** A dropped folder as a browser hands it over: a "file" nobody can read, and the entry that opens it. */
const folder = (name: string, children: unknown[]) => ({
  isFile: false, isDirectory: true, name,
  createReader: () => {
    const portions = [children.slice(0, 1), children.slice(1), []];
    return { readEntries: (answer: (entries: unknown[]) => void) => answer(portions.shift() ?? []) };
  },
});
const inFolder = (name: string) => ({ isFile: true, isDirectory: false, name, file: (answer: (one: File) => void) => answer(file(name)) });
const survey = () => folder("survey", [inFolder("wells.csv"), folder("2025", [inFolder("roads.csv")]), inFolder(".DS_Store")]);

it.each([["the box", box], ["the page", heading]])("takes the files of a folder dropped on %s once each", async (_, target) => {
  await openDialog();
  await drop(target(), transfer([file("survey"), file("trees.csv")], [survey()]));
  expect(taken()).toBe("3");
  // Inside the folder by name: 2025/roads.csv, then wells.csv.
  expect(sent.names).toEqual(["roads.csv"]);
});

it("says that a dropped folder has nothing in it", async () => {
  await drop(heading(), transfer([file("empty")], [folder("empty", [])]));
  expect(host.document.querySelector('[role="alert"]')?.textContent).toContain('The folder "empty" has no files to upload.');
  expect(host.document.querySelector('[aria-label="Upload data files"]')).toBeNull();
});

/** A folder the browser is still reading, and what ends the reading. */
const slowFolder = (name: string, children: unknown[]) => {
  const waiting: (() => void)[] = [];
  const portions = [children, []];
  const entry = {
    isFile: false, isDirectory: true, name,
    createReader: () => ({ readEntries: (answer: (entries: unknown[]) => void) => { waiting.push(() => answer(portions.shift() ?? [])); } }),
  };
  const read = () => act(async () => {
    while (waiting.length > 0) {
      waiting.shift()!();
      await new Promise((r) => setTimeout(r, 5));
    }
  });
  return { entry, read };
};

it.each([["the box", box], ["the page", heading]])("sends a folder dropped on %s to the project that was open at the drop", async (_, target) => {
  await look({ kind: "project", id: "own" });
  if (target === box) await openDialog();
  const { entry, read } = slowFolder("survey", [inFolder("roads.csv")]);
  await drop(target(), transfer([file("survey")], [entry]));
  await look({ kind: "project", id: "shared" });
  await read();
  expect(sent).toMatchObject({ names: ["roads.csv"], into: ["own"] });
});

it("sends nothing of a folder that is still being read when the dialog is closed", async () => {
  await openDialog();
  const { entry, read } = slowFolder("survey", [inFolder("roads.csv")]);
  await drop(box(), transfer([file("survey")], [entry]));
  await act(async () => host.document.querySelector('[aria-label="Close"]')!.click());
  await read();
  expect(sent.names).toEqual([]);
  expect(host.document.querySelector('[aria-label="Upload data files"]'), "the dialog stays closed").toBeNull();
  expect(container.textContent).toContain("was not started");
});

it("takes what is dropped while a file is on its way, once each and in order", async () => {
  await drop(heading(), transfer([file("roads.csv")]));
  await drop(box(), transfer([file("wells.csv")]));
  await drop(heading(), transfer([file("trees.csv")]));
  await drop(box(), transfer([file("survey")], [folder("survey", [inFolder("lakes.csv")])]));
  expect(taken()).toBe("4");
  expect(sent.names, "one at a time").toEqual(["roads.csv"]);
  for (let i = 0; i < 4; i++) await act(async () => sent.answer[i]());
  expect(sent.names).toEqual(["roads.csv", "wells.csv", "trees.csv", "lakes.csv"]);
});

it("sends nothing for the next account: not a folder still being read, nor a file that waits", async () => {
  await openDialog();
  const { entry, read } = slowFolder("survey", [inFolder("lakes.csv")]);
  await drop(box(), transfer([file("roads.csv"), file("wells.csv")]));
  await drop(box(), transfer([file("survey")], [entry]));
  // Another tab signed out: the page ends, and is still there for a moment.
  await act(async () => closePrivateState());
  openPrivateState("ben");
  await read();
  await act(async () => sent.answer[0]());
  expect(sent).toMatchObject({ names: ["roads.csv"], by: ["ada"] });
});
