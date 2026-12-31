import { ReactFlowProvider, type NodeProps } from "@xyflow/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { HostElement } from "../testing/dom-host";
import { mountForm } from "../testing/field-host";
import { note } from "./canvas-fixtures";
import { NoteActionsContext, type NoteActions } from "./note-actions";
import { NoteNode } from "./NoteNode";
import type { NoteFlowNode } from "./to-flow";

/** A note while it is written: its title and its text, each in a field. */

let form: ReturnType<typeof mountForm>;
const commit = vi.fn();
const range = HostElement.prototype as unknown as { setSelectionRange?: () => void };
beforeEach(() => { range.setSelectionRange = () => undefined; form = mountForm(); commit.mockReset(); });
afterEach(() => { form.unmount(); delete range.setSelectionRange; });

const open = (text: string, editing = true) =>
  form.render(
    <ReactFlowProvider>
      <NoteActionsContext value={{ commit } as unknown as NoteActions}>
        <NoteNode {...({ id: "note:n", data: { note: { ...note(), id: "n", text }, editing, locked: false } } as unknown as NodeProps<NoteFlowNode>)} />
      </NoteActionsContext>
    </ReactFlowProvider>,
  );
const title = () => form.one('[aria-label="Note title"]');
const text = () => form.one('[aria-label="Note text"]');
const box = () => form.one("[data-note-editor]");
const leaveFor = (next: HostElement | null) => form.props(box()).onBlur!({ currentTarget: box(), relatedTarget: next });

it("opens a new note with nothing in it, the caret in its text", async () => {
  await open("");
  expect([title().value, text().value]).toEqual(["", ""]);
  expect(form.document.activeElement).toBe(text());
});

it("shows the title and the text of a note apart, with no line of the block that holds the title", async () => {
  await open("---\nlabel: intake\n---\n## Rows\nfrom the ferry");
  expect([title().value, text().value]).toEqual(["intake", "## Rows\nfrom the ferry"]);
  expect(form.all("[data-note-label]")).toHaveLength(0);
  await open("---\nlabel: intake\n---\n## Rows", false);
  expect(form.one("[data-note-label]").textContent).toBe("intake");
});

it("keeps both once the focus leaves the two, and not on the way from one to the other", async () => {
  await open("");
  await form.typeIn(title(), "intake");
  leaveFor(text());
  expect(commit).not.toHaveBeenCalled();
  await form.typeIn(text(), "rows");
  leaveFor(null);
  expect(commit.mock.calls).toEqual([["n", "---\nlabel: intake\n---\nrows", "blur"]]);
});

it("goes from the title to the text with Enter, and closes with Escape from either", async () => {
  await open("");
  title().focus();
  expect(await form.pressKey("Enter")).toBe(true);
  expect(form.document.activeElement).toBe(text());
  expect(commit).not.toHaveBeenCalled();
  title().focus();
  await form.pressKey("Escape");
  expect(commit.mock.calls).toEqual([["n", "", "key"]]);
});

it("counts the title into the limit of the whole note, and says so where a title no longer fits", async () => {
  await open("x".repeat(3_990));
  expect(form.all("[data-note-limit]")).toHaveLength(0);
  await form.typeIn(title(), "intake");
  expect(form.one("[data-note-limit]").textContent).toBe("At the limit of 4,000 characters");
  leaveFor(null);
  expect(commit.mock.calls).toEqual([["n", "x".repeat(3_990), "blur"]]);
});
