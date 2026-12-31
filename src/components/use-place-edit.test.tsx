import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { savesOpen, savesRefused } from "./auth/open-saves";
import { ProjectCrumbTail } from "./shell/ProjectCrumbTail";
import { mountForm } from "./testing/field-host";

/** A name edited in its place: what the server does not take comes back as
 * it was typed, and a Back out of the page knows of it. */

let form: ReturnType<typeof mountForm>;
beforeEach(() => {
  form = mountForm();
  const slot = form.document.createElement("div");
  slot.setAttribute("id", "header-crumb-slot");
  form.document.body.appendChild(slot);
});
afterEach(() => { form.unmount(); vi.restoreAllMocks(); });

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
