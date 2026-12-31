import { useRef, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mountForm } from "../testing/field-host";
import { Dialog } from "./Dialog";
import { BoxInput, NumberInput, Textarea, TextInput } from "./Field";
import { usePopoverDismiss } from "./Popover";
import { escapeBelongsToField } from "./take-back";

/**
 * Escape in a field. A typed change goes and the old value comes back; the
 * window around the field stays, and leaving the field afterwards saves
 * nothing. The next press, with nothing typed, closes the innermost window.
 */

let form: ReturnType<typeof mountForm>;
beforeEach(() => { form = mountForm(); });
afterEach(() => form.unmount());

const closed = vi.fn(), saved = vi.fn(), drawn = vi.fn();
beforeEach(() => { closed.mockClear(); saved.mockClear(); drawn.mockClear(); });

/** A field saved when it is left, in a window, with what the map draws from
 * it as it is typed. */
function Window({ stored = "Harbours", accepted, enter = "leaves" }: { stored?: string; accepted?: string; enter?: "leaves" | "saves" | "nothing" }) {
  const [text, setText] = useState(stored);
  const save = () => { if (text !== stored) saved(text); };
  return (
    <Dialog label="Window" onClose={closed}>
      <TextInput aria-label="Title" value={text} accepted={accepted}
        onChange={(event) => { setText(event.target.value); drawn(event.target.value); }}
        onBlur={save}
        onKeyDown={(event) => { if (event.key === "Enter") { if (enter === "saves") save(); else if (enter === "leaves") event.currentTarget.blur(); } }} />
      <button>Next</button>
    </Dialog>
  );
}
const field = () => form.one('input[aria-label="Title"]');

describe("a typed change in a field", () => {
  it("goes on Escape, on the map as in the field, and the window stays", async () => {
    await form.render(<Window />);
    await form.typeIn(field(), "Ports");
    expect(await form.pressKey("Escape")).toBe(true);
    expect(field().value).toBe("Harbours");
    expect(drawn.mock.calls.map(([text]) => text)).toEqual(["Ports", "Harbours"]);
    expect(closed).not.toHaveBeenCalled();
  });

  it("is not saved when the field is left after Escape", async () => {
    await form.render(<Window />);
    await form.typeIn(field(), "Ports");
    await form.pressKey("Escape");
    await form.leave(field(), form.button("Next"));
    expect(saved).not.toHaveBeenCalled();
  });

  it("closes the window with the next press, and with the first where nothing is typed", async () => {
    await form.render(<Window />);
    await form.typeIn(field(), "Ports");
    await form.pressKey("Escape");
    await form.pressKey("Escape");
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it("counts from the last time the field was entered", async () => {
    await form.render(<Window />);
    await form.typeIn(field(), "Ports");
    await form.press(form.button("Next"));
    await form.leave(field(), form.button("Next"));
    field().focus();
    await form.typeIn(field(), "Ports and quays");
    await form.pressKey("Escape");
    expect(field().value).toBe("Ports");
  });

  it("goes back to the saved value where the field says it, also after a refused one", async () => {
    await form.render(<Window accepted="Harbours" />);
    await form.typeIn(field(), "Ports");
    await form.leave(field(), form.button("Next"));
    // Refused: the field still shows what was typed.
    field().focus();
    expect(field().value).toBe("Ports");
    expect(await form.pressKey("Escape")).toBe(true);
    expect(field().value).toBe("Harbours");
  });

  it("does not give up what Enter saved while the field kept the focus", async () => {
    await form.render(<Window enter="saves" accepted="Harbours" />);
    await form.typeIn(field(), "Ports");
    await form.pressKey("Enter");
    expect(saved).toHaveBeenCalledWith("Ports");
    await form.render(<Window enter="saves" accepted="Ports" />);
    await form.pressKey("Escape");
    expect(field().value).toBe("Ports");
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it("comes back after an Enter that saved nothing", async () => {
    await form.render(<Window enter="nothing" />);
    await form.typeIn(field(), "Ports");
    await form.pressKey("Enter");
    expect(await form.pressKey("Escape")).toBe(true);
    expect([field().value, closed.mock.calls.length]).toEqual(["Harbours", 0]);
  });

  it("goes back to what was saved last, while the field keeps the focus", async () => {
    await form.render(<Window accepted="Harbours" />);
    await form.typeIn(field(), "Ports");
    // Saved a moment after the last letter, and typed on.
    await form.render(<Window accepted="Ports" />);
    await form.typeIn(field(), "Ports and quays");
    await form.pressKey("Escape");
    expect([field().value, closed.mock.calls.length]).toEqual(["Ports", 0]);
    await form.pressKey("Escape");
    expect([field().value, closed.mock.calls.length]).toEqual(["Ports", 1]);
  });

  it("stays while an input method is composing: Escape is its own", async () => {
    await form.render(<Window />);
    await form.typeIn(field(), "みなと");
    await form.pressKey("Escape", { isComposing: true, keyCode: 229 });
    expect(field().value).toBe("みなと");
  });

  it("is seen by a listener that hears the key first", async () => {
    await form.render(<Window />);
    field().focus();
    expect(escapeBelongsToField(field() as unknown as EventTarget)).toBe(false);
    await form.typeIn(field(), "Ports");
    expect(escapeBelongsToField(field() as unknown as EventTarget)).toBe(true);
    expect(escapeBelongsToField(form.button("Next") as unknown as EventTarget)).toBe(false);
    expect(escapeBelongsToField(null)).toBe(false);
  });
});

describe("the other fields", () => {
  function Fields() {
    const [query, setQuery] = useState(""), [size, setSize] = useState("5"), [note, setNote] = useState("One line"), [message, setMessage] = useState("");
    const [naming, setNaming] = useState(true), [listed, setListed] = useState(true);
    return (
      <Dialog label="Window" onClose={closed}>
        <BoxInput aria-label="Search" type="search" accepted="" value={query} onChange={(event) => setQuery(event.target.value)} />
        <NumberInput aria-label="Size" value={size} onChange={(event) => setSize(event.target.value)} />
        <Textarea aria-label="Note" value={note} onChange={(event) => setNote(event.target.value)} />
        <Textarea aria-label="Message" accepted={null} value={message} onChange={(event) => setMessage(event.target.value)} />
        {naming && <TextInput aria-label="Name" defaultValue="Harbours" onCancel={() => setNaming(false)} />}
        <TextInput aria-label="Table" accepted="" value={query} onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => { if (event.key === "Escape" && listed) { event.preventDefault(); setListed(false); } }} />
        {listed && <ul />}
      </Dialog>
    );
  }
  const named = (label: string) => [...form.all("input"), ...form.all("textarea")].find((each) => each.getAttribute("aria-label") === label)!;
  beforeEach(() => form.render(<Fields />));

  it("a search is emptied, whenever it was typed", async () => {
    await form.typeIn(named("Search"), "ports");
    await form.leave(named("Search"), named("Size"));
    named("Search").focus();
    await form.pressKey("Escape");
    expect(named("Search").value).toBe("");
    expect(closed).not.toHaveBeenCalled();
  });

  it("a number and a longer text come back", async () => {
    await form.typeIn(named("Size"), "50");
    await form.pressKey("Escape");
    expect(named("Size").value).toBe("5");
    await form.typeIn(named("Note"), "Two\nlines");
    await form.pressKey("Escape");
    expect(named("Note").value).toBe("One line");
    expect(closed).not.toHaveBeenCalled();
  });

  it("a message keeps its text, and its window closes", async () => {
    await form.typeIn(named("Message"), "Which harbours");
    await form.pressKey("Escape");
    expect(named("Message").value).toBe("Which harbours");
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it("a name edited in its place ends the edit alone, typed in or not", async () => {
    named("Name").focus();
    await form.pressKey("Escape");
    expect(named("Name")).toBeUndefined();
    expect(closed).not.toHaveBeenCalled();
  });

  it("an open list closes first, then the text goes, then the window", async () => {
    await form.typeIn(named("Table"), "po");
    await form.pressKey("Escape");
    expect([form.all("ul").length, named("Table").value]).toEqual([0, "po"]);
    await form.pressKey("Escape");
    expect(named("Table").value).toBe("");
    expect(closed).not.toHaveBeenCalled();
    await form.pressKey("Escape");
    expect(closed).toHaveBeenCalledTimes(1);
  });
});

describe("one window in another", () => {
  const outer = vi.fn(), panel = vi.fn();
  function Panel() {
    const [open, setOpen] = useState(false), [over, setOver] = useState(false);
    const content = useRef<HTMLDivElement>(null);
    usePopoverDismiss({ open, onClose: () => { panel(); setOpen(false); }, contentRef: content });
    return (
      <>
        <button onClick={() => setOpen(true)}>Open panel</button>
        <button onClick={() => setOver(true)}>Open window</button>
        {open && <div ref={content} data-panel />}
        {over && <Dialog label="Inner" onClose={() => { closed(); setOver(false); }}>Inner</Dialog>}
      </>
    );
  }
  beforeEach(async () => {
    outer.mockClear(); panel.mockClear();
    await form.render(<Dialog label="Outer" onClose={outer}><Panel /></Dialog>);
  });

  it("closes the panel in a window, not the window", async () => {
    await form.press(form.button("Open panel"));
    await form.pressKey("Escape");
    expect([panel.mock.calls.length, outer.mock.calls.length]).toEqual([1, 0]);
    await form.pressKey("Escape");
    expect(outer).toHaveBeenCalledTimes(1);
  });

  it("closes the window over a window, and only it", async () => {
    await form.press(form.button("Open window"));
    await form.pressKey("Escape");
    expect([closed.mock.calls.length, outer.mock.calls.length]).toEqual([1, 0]);
    await form.pressKey("Escape");
    expect(outer).toHaveBeenCalledTimes(1);
  });
});
