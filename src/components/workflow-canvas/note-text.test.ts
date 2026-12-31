import { describe, it, expect } from "vitest";
import { clampNoteText, NEW_NOTE_TEXT, NOTE_TEXT_MAX, noteLength, noteName, readNoteText, writeNoteText } from "./note-text";

describe("a note's text", () => {
  it("reads the label from a leading fenced block as the API documents it", () => {
    expect(readNoteText("---\nlabel: intake\n---\n## Intake\nrows")).toEqual({ label: "intake", body: "## Intake\nrows" });
    // A second line in the block does not unmake it; the first label: line wins.
    expect(readNoteText("---\ncolour: red\nlabel:  two words \nlabel: other\n---\nbody")).toEqual({ label: "two words", body: "body" });
    // A blank value, or no label line, is no label; the block is still not body.
    expect(readNoteText("---\nlabel:\n---\nbody")).toEqual({ label: null, body: "body" });
    expect(readNoteText("---\nnote: x\n---\nbody")).toEqual({ label: null, body: "body" });
    // No block at all; a leading fence with no closing fence is body text.
    expect(readNoteText("plain\ntext")).toEqual({ label: null, body: "plain\ntext" });
    expect(readNoteText("---\nlabel: lost\nbody")).toEqual({ label: null, body: "---\nlabel: lost\nbody" });
    // Windows line ends read the same.
    expect(readNoteText("---\r\nlabel: crlf\r\n---\r\nbody")).toEqual({ label: "crlf", body: "body" });
  });

  it("counts and clamps in the API's measure, where a character outside the basic plane is two", () => {
    expect(noteLength("abc")).toBe(3);
    expect(noteLength("a😀")).toBe(3);
    const long = "x".repeat(NOTE_TEXT_MAX - 2) + "😀";
    expect(noteLength(long)).toBe(NOTE_TEXT_MAX);
    expect(clampNoteText(long)).toBe(long);
    expect(clampNoteText(long + "y").length).toBe(NOTE_TEXT_MAX);
  });

  it("names a note by its label, or Note", () => {
    expect(noteName("---\nlabel: intake\n---\n")).toBe("Note, intake");
    expect(noteName("no label here")).toBe("Note");
  });
});

describe("a note's title and its text, written apart", () => {
  it("starts with neither", () => {
    expect(NEW_NOTE_TEXT).toBe("");
    expect(readNoteText(NEW_NOTE_TEXT)).toEqual({ label: null, body: "" });
  });

  it("puts the title in the block the API documents, and leaves no block without one", () => {
    expect(writeNoteText("", "intake", "rows")).toBe("---\nlabel: intake\n---\nrows");
    expect(writeNoteText("", "  two words ", "")).toBe("---\nlabel: two words\n---\n");
    expect(writeNoteText("", " ", "rows")).toBe("rows");
    expect(writeNoteText("---\nlabel: intake\n---\nrows", "", "rows")).toBe("rows");
    expect(writeNoteText("---\nlabel: intake\n---\nrows", "exit", "rows")).toBe("---\nlabel: exit\n---\nrows");
  });

  it("keeps the other lines a program wrote into the block", () => {
    const was = "---\nowner: x\nlabel: intake\n---\nrows";
    expect(writeNoteText(was, "exit", "more")).toBe("---\nowner: x\nlabel: exit\n---\nmore");
    expect(writeNoteText(was, "", "rows")).toBe("---\nowner: x\n---\nrows");
    expect(writeNoteText("---\nowner: x\n---\nrows", "intake", "rows")).toBe("---\nlabel: intake\nowner: x\n---\nrows");
  });

  it.each(["", "plain", "---\nlabel: intake\n---", "---\r\nlabel: intake\r\n---\r\nrows", "---\nlabel:\n---\nrows"])("leaves a text nobody changed as it was: %j", (was) => {
    const { label, body } = readNoteText(was);
    expect(writeNoteText(was, label ?? "", body)).toBe(was);
  });

  it("reads back what was typed, a text that starts like a block too", () => {
    for (const [title, body] of [["", "---\nrows\n---\nmore"], ["intake", "---\nrows\n---\nmore"], ["", "---\nno end"], ["a: b", "\n\nrows"]]) {
      expect(readNoteText(writeNoteText("", title, body))).toEqual({ label: title || null, body });
    }
  });
});
