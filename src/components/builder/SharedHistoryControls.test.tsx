import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SignedIn } from "../sharing/signed-in";
import { SharedHistoryControls } from "./SharedHistoryControls";
import type { SharedHistory } from "./shared-history";

const ada = { name: "Ada Okafor", sqlName: "ada" };
const history: SharedHistory = { canUndo: true, canRedo: true, undoTarget: { eligible: false, reason: "Only Lena can change how this map is published.", steps: [
  { id: "a", scope: "layer", targetId: "l1", name: "Stations", op: "update", author: ada, createdAt: "now" },
  { id: "b", scope: "map", targetId: "map", name: "Trams", op: "update", author: ada, createdAt: "now" },
] }, redoTarget: { eligible: true, reason: null, steps: [{ id: "c", scope: "layer", targetId: "l1", name: "Stations", op: "delete", author: ada, createdAt: "old" }] } };

function hints(props: Partial<React.ComponentProps<typeof SharedHistoryControls>> = {}) {
  const html = renderToStaticMarkup(<SignedIn account={ada}>
    <SharedHistoryControls history={history} onUndo={() => {}} onRedo={() => {}} {...props} />
  </SignedIn>);
  return [...html.matchAll(/<button[^>]*>/g)].map(([tag]) => ({
    name: tag.match(/aria-label="([^"]*)"/)?.[1], hint: tag.match(/data-hint="([^"]*)"/)?.[1], disabled: tag.includes('disabled=""'),
  }));
}

describe("Undo and Redo in the header", () => {
  it("say what each would do or why it cannot, a blocked group whole, before anybody presses", () => {
    const blocked = "Can’t undo your changes to Stations and this map: only Lena can change how this map is published.";
    expect(hints()).toEqual([
      { name: blocked, hint: blocked, disabled: true },
      { name: "Redo removing Stations", hint: "Redo removing Stations (⇧⌘Z / Ctrl+Y)", disabled: false },
    ]);
  });

  it("say that both are off, without a shortcut, after a refused save", () => {
    const off = (word: string) => `${word} is off until you reload: Jonas saved a newer version.`;
    expect(hints({ off: { kind: "stale", saver: "Jonas" } })).toEqual(["Undo", "Redo"].map((word) => ({ name: off(word), hint: off(word), disabled: true })));
  });

  it("keep what they said while a save is on its way", () => {
    expect(hints({ saving: true })[1]).toEqual({ name: "Redo removing Stations", hint: "Redo removing Stations (⇧⌘Z / Ctrl+Y)", disabled: true });
  });

  it("offer the last point while a shape is unfinished, and nothing to redo", () => {
    expect(hints({ drawing: "point" })).toEqual([
      { name: "Undo the last point", hint: "Undo the last point (⌘Z / Ctrl+Z)", disabled: false },
      { name: "Nothing to redo", hint: "Nothing to redo", disabled: true },
    ]);
  });
});
