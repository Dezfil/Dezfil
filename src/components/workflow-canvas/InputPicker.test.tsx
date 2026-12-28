import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { moduleClass } from "../testing/css-rules";
import { HostElement, HostEvent, installDomHost } from "../testing/dom-host";
import { TICK } from "../testing/menu-dress";
import { InputPicker } from "./InputPicker";
import type { PickerOption } from "./node-panel-model";

/** The picker by its keys and by a press, and the tick on the source that is picked. */

const source = (name: string, reason: string | null = null): PickerOption => ({ name, label: name, node: false, reason, kind: "point", fact: "12 rows" });
let host: ReturnType<typeof installDomHost>;
let root: ReturnType<typeof createRoot>;
let picks: (string | null)[];
const proto = HostElement.prototype as unknown as { scrollIntoView?: () => void };

beforeEach(() => {
  host = installDomHost();
  proto.scrollIntoView = () => {};
  picks = [];
  root = createRoot(host.document.body.appendChild(host.document.createElement("div")) as unknown as Element);
  draw("stops");
});
afterEach(() => {
  act(() => root.unmount());
  delete proto.scrollIntoView;
  host.uninstall();
});

const draw = (current: string | null) => act(() => root.render(
  <InputPicker id="input" name="points" label="Points" current={current} onPick={(name) => picks.push(name)}
    options={{ accepted: [source("stops"), source("racks")], elsewhere: [], refused: [source("roads", "Points takes points, and roads holds lines.")] }} />,
));
const trigger = () => host.document.querySelector('button[role="combobox"]')!;
const isOpen = () => host.document.querySelector("[data-picker-pop]") !== null;
/** A key on what has the focus, given to its own handler: the host sends no key to a text box. */
const key = (name: string, repeat = false) => act(() => {
  const on = host.document.activeElement as unknown as Record<string, { onKeyDown: (e: unknown) => void }>;
  on[Object.keys(on).find((k) => k.startsWith("__reactProps$"))!].onKeyDown({ key: name, repeat, preventDefault: () => {}, stopPropagation: () => {} });
});

it("a key held down opens the list once, and neither picks nor opens it again", () => {
  act(() => trigger().focus());
  key("Enter");
  expect([isOpen(), host.document.activeElement?.tagName]).toEqual([true, "INPUT"]);
  // The first row clears the input: a held key must not reach it.
  key("Enter", true);
  expect([picks, isOpen()]).toEqual([[], true]);
  key("ArrowDown");
  key("ArrowDown", true);
  key("Enter");
  expect([picks, isOpen()]).toEqual([["racks"], false]);
  key("Enter", true);
  key(" ", true);
  expect([picks, isOpen()]).toEqual([["racks"], false]);
});

it("ticks the picked source, and no other, beside a name that may be cut short", () => {
  const name = moduleClass("name", "src/components/workflow-canvas/InputPicker.module.css");
  const ticked = () => host.document.querySelectorAll('[role="option"]').flatMap((row) => {
    const ticks = row.querySelectorAll("path").filter((path) => path.getAttribute("d") === TICK);
    return ticks.map((tick) => ({ row: row.querySelector(`.${name}`)!.textContent, cut: tick.closest(`.${name}`) !== null }));
  });
  act(() => trigger().click());
  expect(ticked()).toEqual([{ row: "stops", cut: false }]);
  draw(null);
  expect(ticked()).toEqual([{ row: "not set", cut: false }]);
});

it("keeps the typing in the box when a row or a heading is pressed", () => {
  act(() => trigger().click());
  const press = (on: HostElement) => {
    const event = new HostEvent("pointerdown", { bubbles: true, cancelable: true });
    act(() => { on.dispatchEvent(event); });
    return event.defaultPrevented;
  };
  expect(host.document.querySelectorAll('[role="option"]').map(press)).toEqual([true, true, true, true]);
  expect(press(host.document.querySelector("[data-picker-group]")!.previousSibling as HostElement)).toBe(true);
  // The list itself is left alone: its scrollbar is dragged by it.
  expect(press(host.document.querySelector('[role="listbox"]')!)).toBe(false);
});
