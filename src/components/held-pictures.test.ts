import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { dropHeldPicturesForTests, holdPicturesWhenIdle } from "./held-pictures";

let idle: (() => void)[];
let asked: { src: string; priority: string }[];

beforeEach(() => {
  idle = [];
  asked = [];
  vi.stubGlobal("window", {
    requestIdleCallback: (work: () => void) => idle.push(work),
    cancelIdleCallback: (id: number) => { idle[id - 1] = () => {}; },
  });
  vi.stubGlobal("navigator", {});
  vi.stubGlobal("Image", class {
    fetchPriority = "auto";
    onerror: (() => void) | null = null;
    set src(value: string) { asked.push({ src: value, priority: this.fetchPriority }); if (value.includes("gone")) this.onerror?.(); }
  });
});
afterEach(() => { dropHeldPicturesForTests(); vi.unstubAllGlobals(); });
const rest = () => { for (const work of idle.splice(0)) work(); };

it("fetches the pictures once the page is idle, behind everything else, and each one once", () => {
  holdPicturesWhenIdle(["/a", "/b"]);
  expect(asked).toEqual([]);
  rest();
  expect(asked).toEqual([{ src: "/a", priority: "low" }, { src: "/b", priority: "low" }]);
  holdPicturesWhenIdle(["/a", "/b", "/c"]);
  rest();
  expect(asked.map((one) => one.src)).toEqual(["/a", "/b", "/c"]);
});

it("fetches nothing for a page that was left, nor where the person saves data", () => {
  holdPicturesWhenIdle(["/a"])();
  rest();
  vi.stubGlobal("navigator", { connection: { saveData: true } });
  holdPicturesWhenIdle(["/b"]);
  rest();
  expect(asked).toEqual([]);
});
