import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { savesOpen, savesRefused } from "./auth/open-saves";
import { PlaceName } from "./PlaceName";
import { ProjectCrumbTail } from "./shell/ProjectCrumbTail";
import { HostElement } from "./testing/dom-host";
import { mountForm } from "./testing/field-host";
import { usePlaceEdit } from "./use-place-edit";

/** A name edited in its place: what the server does not take comes back as
 * it was typed, and a Back out of the page knows of it. */

let form: ReturnType<typeof mountForm>;
beforeEach(() => {
  form = mountForm();
  const slot = form.document.createElement("div");
  slot.setAttribute("id", "header-crumb-slot");
  form.document.body.appendChild(slot);
  // Nothing is laid out here; the message under a long name asks where its field is.
  Object.assign(HostElement.prototype, { getBoundingClientRect: () => ({ left: 0, bottom: 0 }) });
});
afterEach(() => { form.unmount(); Reflect.deleteProperty(HostElement.prototype, "getBoundingClientRect"); vi.restoreAllMocks(); });

const field = () => form.all("input")[0];
const typeAndLeave = async (name: string) => {
  await form.typeIn(field(), name);
  await form.leave(field(), form.document.body);
};

it("closes once the name is stored, and says that it is on its way until then", async () => {
  let answer!: (problem: string | null) => void;
  const save = vi.fn(() => new Promise<string | null>((resolve) => { answer = resolve; }));
  await form.render(<ProjectCrumbTail projectId="p" name="Ferries" onRename={save} />);
  await form.press(form.button("Ferries"));
  await typeAndLeave("Ferries of Crete");
  expect(save).toHaveBeenCalledExactlyOnceWith("Ferries of Crete");
  expect([savesOpen(), savesRefused()]).toEqual([true, false]);
  answer(null); await form.settle();
  expect([savesOpen(), savesRefused()]).toEqual([false, false]);
  expect(field()).toBeUndefined();
});

it("brings a refused name back into the field, without taking the focus", async () => {
  await form.render(<ProjectCrumbTail projectId="p" name="Ferries" onRename={async () => "This name is taken."} />);
  await form.press(form.button("Ferries"));
  await typeAndLeave("Ferries of Crete");
  await form.settle();
  expect(field().value).toBe("Ferries of Crete");
  expect(field().getAttribute("aria-invalid")).toBe("true");
  expect(form.document.activeElement).not.toBe(field());
  expect([savesOpen(), savesRefused()]).toEqual([false, true]);
  // Escape gives up the name; the project keeps the one it had.
  field().focus();
  expect(await form.pressKey("Escape")).toBe(true);
  expect(field()).toBeUndefined();
  expect(savesRefused()).toBe(false);
});

/** Several texts under one hook, as the cards of a page have them. */
function Cards({ save, names }: { save: (text: string, of: string) => Promise<string | null>; names: Record<string, string> }) {
  const edit = usePlaceEdit(save, 20);
  return <>
    {Object.entries(names).map(([id, name]) => edit.edit?.of === id
      ? <PlaceName key={id} label={`Name of ${id}`} edit={edit} />
      : <button key={id} onClick={() => edit.open(name, id)}>{edit.shown(name, id)}</button>)}
    <button onClick={() => edit.forget("a")}>Delete Ports</button>
  </>;
}
const NAMES = { a: "Ports", b: "Quays" };
const shown = () => form.all("input").map((each) => [each.getAttribute("aria-label"), each.value, each.getAttribute("aria-invalid")]);
/** Each save waits for its answer, by what it is of. */
const answered = () => {
  const waiting: { of: string; end: (problem: string | null) => void }[] = [];
  return { save: vi.fn((_text: string, of: string) => new Promise<string | null>((end) => { waiting.push({ of, end }); })),
    answer: async (of: string, problem: string | null) => { waiting.splice(waiting.findIndex((each) => each.of === of), 1)[0].end(problem); await form.settle(); } };
};

it("holds a refused text while another one is typed, and brings it back once that has ended", async () => {
  const { save, answer } = answered();
  await form.render(<Cards save={save} names={NAMES} />);
  await form.press(form.button("Ports")); await typeAndLeave("Ports of Crete");
  await form.press(form.button("Quays")); await form.typeIn(field(), "Quays of Crete");
  await answer("a", "This name is taken.");
  expect(shown()).toEqual([["Name of b", "Quays of Crete", null]]);
  expect(savesRefused()).toBe(true);
  await form.leave(field(), form.document.body);
  expect(shown()).toEqual([["Name of a", "Ports of Crete", "true"]]);
  await answer("b", null);
  expect([savesOpen(), savesRefused()]).toEqual([false, true]);
  // Escape gives it up, and nothing is left to ask about.
  field().focus(); await form.pressKey("Escape");
  expect([shown(), savesRefused()]).toEqual([[], false]);
});

it("opens a refused text again where its own field is opened, and holds the one that stood there", async () => {
  const { save, answer } = answered();
  await form.render(<Cards save={save} names={NAMES} />);
  await form.press(form.button("Ports")); await typeAndLeave("Ports of Crete"); await answer("a", "This name is taken.");
  await form.press(form.button("Quays")); await typeAndLeave("Quays");
  expect(shown()).toEqual([["Name of a", "Ports of Crete", "true"]]);
  expect(save).toHaveBeenCalledOnce();
  // One that is too long stays with its own card as well.
  await form.press(form.button("Quays")); await typeAndLeave("Quays of the whole of Crete");
  await form.press(form.button("Ports"));
  expect(shown()).toEqual([["Name of a", "Ports of Crete", "true"]]);
  await form.press(form.button("Delete Ports"));
  expect(shown()).toEqual([["Name of b", "Quays of the whole of Crete", "true"]]);
});

it("goes by the last attempt: an older refusal takes nothing from a newer text", async () => {
  const { save, answer } = answered();
  await form.render(<Cards save={save} names={NAMES} />);
  await form.press(form.button("Ports")); await typeAndLeave("First");
  await form.press(form.button("First")); await typeAndLeave("Second");
  await answer("a", "Too slow.");
  expect(shown()).toEqual([]);
  await answer("a", "This name is taken.");
  expect(shown()).toEqual([["Name of a", "Second", "true"]]);
});

it("shows a name on its way, and opens with it", async () => {
  const { save, answer } = answered();
  await form.render(<Cards save={save} names={NAMES} />);
  await form.press(form.button("Ports")); await typeAndLeave("Ports of Crete");
  await form.press(form.button("Ports of Crete"));
  expect(field().value).toBe("Ports of Crete");
  // Left as it is, or with a space more, it is not saved again.
  await typeAndLeave("Ports of Crete ");
  expect(save).toHaveBeenCalledOnce();
  await answer("a", null);
  expect(form.button("Ports"), "the page has the name now").toBeTruthy();
  await form.press(form.button("Quays")); await typeAndLeave("  ");
  await answer("b", null);
  expect(form.button("Quays")).toBeTruthy();
});

it("saves a refused name again that is typed once more over another one", async () => {
  const { save, answer } = answered();
  await form.render(<Cards save={save} names={NAMES} />);
  await form.press(form.button("Ports")); await typeAndLeave("Ports of Crete");
  await form.press(form.button("Ports of Crete")); await form.typeIn(field(), "Ports of Rhodes");
  await answer("a", "This name is taken.");
  expect(shown()).toEqual([["Name of a", "Ports of Rhodes", null]]);
  await typeAndLeave("Ports of Crete");
  expect(save.mock.calls.map(([text]) => text)).toEqual(["Ports of Crete", "Ports of Crete"]);
});
