import { expect, it, vi } from "vitest";
import { takeDroppedFiles } from "./dropped-files";
import type { UploadQueue } from "./use-upload-queue";

const file = (name: string) => new File(["x"], name);
const entry = (name: string) => ({ isFile: true, isDirectory: false, name, file: (answer: (one: File) => void) => answer(file(name)) });
const unreadable = (name: string) => ({ isFile: true, isDirectory: false, name, file: (_: unknown, refuse: (e: Error) => void) => refuse(new Error("gone")) });
/** A folder whose reader answers in portions of a hundred, as Chromium's does. */
const folder = (name: string, children: { name: string }[]) => ({
  isFile: false, isDirectory: true, name,
  createReader: () => {
    let at = 0;
    return { readEntries: (answer: (entries: unknown[]) => void) => { answer(children.slice(at, at + 100)); at += 100; } };
  },
});
const dropOf = (files: File[], entries: unknown[]) => ({
  files,
  items: files.map((one, i) => ({ kind: "file", getAsFile: () => one, webkitGetAsEntry: () => entries[i] ?? null })),
}) as unknown as DataTransfer;

/** A queue that keeps a place for each folder and hands over what is delivered to it. */
const queueOf = (open = true) => ({ add: vi.fn(), reserve: vi.fn<UploadQueue["reserve"]>(() => () => open) });
const taken = (transfer: DataTransfer) =>
  new Promise<[File[], string | null]>((r) => takeDroppedFiles(transfer, queueOf(), (files, note) => r([files, note])));

it("hands files over at once, in the order they were dropped, when there is no folder", () => {
  const take = vi.fn(), queue = queueOf();
  takeDroppedFiles(dropOf([file("b.csv"), file("a.csv")], [entry("b.csv")]), queue, take);
  expect(queue.add.mock.calls.map(([files]) => files.map((f: File) => f.name))).toEqual([["b.csv", "a.csv"]]);
  expect(queue.reserve).not.toHaveBeenCalled();
  expect(take.mock.calls.map(([files, note]) => [files.map((f: File) => f.name), note])).toEqual([[["b.csv", "a.csv"], null]]);
});

it("hands over nothing for a drop without files", () => {
  const take = vi.fn(), queue = queueOf();
  takeDroppedFiles(dropOf([], []), queue, take);
  expect([take, queue.add, queue.reserve].map((f) => f.mock.calls)).toEqual([[], [], []]);
});

it("reads a folder of any size and depth, and leaves the system's own files out", async () => {
  const many = Array.from({ length: 250 }, (_, i) => entry(`part-${i + 1}.csv`));
  const tree = folder("data", [entry(".DS_Store"), entry("Thumbs.db"), folder("__MACOSX", [entry("x.csv")]), folder("deep", [folder("deeper", [entry("roads.csv")])]), ...many]);
  const [files, note] = await taken(dropOf([file("data"), file("last.csv")], [tree]));
  expect(files.map((f) => f.name)).toEqual(["roads.csv", ...many.map((m) => m.name), "last.csv"]);
  expect(note).toBeNull();
});

it("names what a folder held and the browser could not read", async () => {
  const [files, note] = await taken(dropOf([file("data")], [folder("data", [entry("a.csv"), unreadable("b.csv")])]));
  expect(files.map((f) => f.name)).toEqual(["a.csv"]);
  expect(note).toBe("Could not be read from the folder: b.csv.");
});

it("keeps the place of a folder as it is dropped, and says nothing of one that was stopped meanwhile", async () => {
  const take = vi.fn(), queue = queueOf(false);
  takeDroppedFiles(dropOf([file("data")], [folder("data", [entry("a.csv")])]), queue, take);
  expect(queue.reserve.mock.calls, "before anything of it is read").toEqual([["data"]]);
  await new Promise((r) => setTimeout(r, 20));
  expect([queue.add.mock.calls, take.mock.calls]).toEqual([[], []]);
});
