import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { HostElement, installDomHost } from "../testing/dom-host";
import { InputPicker } from "./InputPicker";
import type { PickerOption } from "./node-panel-model";

/** The picker by its keys: a held Enter opens it once and picks nothing. */

const source = (name: string): PickerOption => ({ name, label: name, node: false, reason: null, kind: "point", fact: "12 rows" });
let host: ReturnType<typeof installDomHost>;
let root: ReturnType<typeof createRoot>;
let picks: (string | null)[];
const proto = HostElement.prototype as unknown as { scrollIntoView?: () => void };

beforeEach(() => {
  host = installDomHost();
  proto.scrollIntoView = () => {};
  picks = [];
  root = createRoot(host.document.body.appendChild(host.document.createElement("div")) as unknown as Element);
  act(() => root.render(
    <InputPicker id="input" name="points" label="Points" current="stops" onPick={(name) => picks.push(name)}
      options={{ accepted: [source("stops"), source("racks")], elsewhere: [], refused: [] }} />,
  ));
});
afterEach(() => {
  act(() => root.unmount());
  delete proto.scrollIntoView;
  host.uninstall();
});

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
