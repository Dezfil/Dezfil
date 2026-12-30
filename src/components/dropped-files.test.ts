import { expect, it, vi } from "vitest";
import { takeDroppedFiles } from "./dropped-files";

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

it("hands files over at once, in the order they were dropped, when there is no folder", () => {
  const take = vi.fn();
  takeDroppedFiles(dropOf([file("b.csv"), file("a.csv")], [entry("b.csv")]), take);
  expect(take.mock.calls.map(([files, note]) => [files.map((f: File) => f.name), note])).toEqual([[["b.csv", "a.csv"], null]]);
});

it("hands over nothing for a drop without files", () => {
  const take = vi.fn();
  takeDroppedFiles(dropOf([], []), take);
  expect(take).not.toHaveBeenCalled();
});

it("reads a folder of any size and depth, and leaves the system's own files out", async () => {
  const many = Array.from({ length: 250 }, (_, i) => entry(`part-${i + 1}.csv`));
  const tree = folder("data", [entry(".DS_Store"), entry("Thumbs.db"), folder("__MACOSX", [entry("x.csv")]), folder("deep", [folder("deeper", [entry("roads.csv")])]), ...many]);
  const [files, note] = await new Promise<[File[], string | null]>((r) => takeDroppedFiles(dropOf([file("data"), file("last.csv")], [tree]), (f, n) => r([f, n])));
  expect(files.map((f) => f.name)).toEqual(["roads.csv", ...many.map((m) => m.name), "last.csv"]);
  expect(note).toBeNull();
});

it("names what a folder held and the browser could not read", async () => {
  const [files, note] = await new Promise<[File[], string | null]>((r) => takeDroppedFiles(dropOf([file("data")], [folder("data", [entry("a.csv"), unreadable("b.csv")])]), (f, n) => r([f, n])));
  expect(files.map((f) => f.name)).toEqual(["a.csv"]);
  expect(note).toBe("Could not be read from the folder: b.csv.");
});
