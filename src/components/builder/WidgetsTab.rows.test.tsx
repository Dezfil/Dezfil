import { useState, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_WIDGETS, WIDGET_KINDS, WIDGET_TYPES, type MapWidget, type WidgetType } from "@/lib/widgets";
import { aMap } from "../testing/a-map";
import { HostElement } from "../testing/dom-host";
import { mountForm } from "../testing/field-host";
import { WidgetsTabHost as WidgetsTab } from "../testing/widgets-tab";

/**
 * A widget's row: its kind by the name a person reads, the eye of a layer's
 * row, and a menu for the rest, Delete with the focus going on to what is left.
 */
vi.mock("../widgets/SortableCards", () => ({
  SortableCards: ({ ids, render }: { ids: string[]; render: (id: string, floating: boolean) => ReactNode }) => ids.map((id) => <div key={id}>{render(id, false)}</div>),
}));

const widget = (title: string, type: WidgetType = "category"): MapWidget => ({
  id: title.toLowerCase(), type, layerId: type === "note" ? null : "collisions", title, field: type === "note" || type === "formula" ? null : "line",
  agg: "count", aggField: null, unit: null, note: null, format: null, visible: true,
});
const proto = HostElement.prototype as unknown as Record<string, unknown>;
let page: ReturnType<typeof mountForm>;
let changes: MapWidget[][];
beforeEach(() => {
  page = mountForm();
  changes = [];
  Object.assign(page.document.defaultView!, { innerWidth: 1440, innerHeight: 900 });
  proto.getBoundingClientRect = () => ({ top: 200, left: 300, bottom: 224, right: 324, width: 24, height: 24 });
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ filterable: [] })));
});
afterEach(() => { page.unmount(); delete proto.getBoundingClientRect; vi.unstubAllGlobals(); });

function Tab({ first }: { first: MapWidget[] }) {
  const [widgets, setWidgets] = useState(first);
  return <WidgetsTab map={aMap({ widgets })} onChange={(next) => { changes.push(next); setWidgets(next); }} onPublishedToggle={() => {}} />;
}
const show = (...widgets: MapWidget[]) => page.render(<Tab first={widgets} />);
const heads = () => page.all("[data-widget-head]").map((head) => head.getAttribute("aria-label"));
const items = () => page.all('[role="menuitem"]').map((item) => item.textContent);
const choose = async (menu: string, item: string) => {
  await page.press(page.button(menu));
  await page.press(page.all('[role="menuitem"]').find((each) => each.textContent === item)!);
};
const focus = () => page.document.activeElement?.getAttribute("aria-label") ?? page.document.activeElement?.textContent;

describe("a widget's row", () => {
  it("names each kind as the tiles of the editor do", async () => {
    await show(...WIDGET_TYPES.map((type) => widget(`A ${type}`, type)));
    expect(page.all("small").map((kind) => kind.textContent)).toEqual(["Number", "Categories", "Histogram", "Note"]);
    await page.press(page.one("[data-add-widget-row]"));
    expect(page.all("[data-add-type]").map((tile) => tile.childNodes.at(-1)!.textContent)).toEqual(WIDGET_TYPES.map((type) => WIDGET_KINDS[type]));
  });

  it("has a layer's eye, which says what it does to what", async () => {
    await show(widget("Riders"), widget("About", "note"));
    const eye = (name: string) => page.button(name);
    expect([eye("Hide widget Riders").getAttribute("data-hint"), eye("Hide note About").getAttribute("data-hint")]).toEqual(["Hide widget", "Hide note"]);
    expect(eye("Hide widget Riders").getAttribute("data-tone")).toBe("accent");
    await page.press(eye("Hide widget Riders"));
    expect(changes.at(-1)!.map((each) => each.visible)).toEqual([false, true]);
    expect(eye("Show widget Riders").getAttribute("data-tone")).toBe("default");
    expect(eye("Show widget Riders").getAttribute("data-hint")).toBe("Show widget");
    // The eye is not the row: no editor opened.
    expect(page.all("[data-widget-form]")).toEqual([]);
  });

  it("keeps the rest in a menu: its editor, and Delete", async () => {
    await show(widget("Riders"), widget("About", "note"));
    await page.press(page.button("Widget menu for Riders"));
    expect(items()).toEqual(["Widget options", "Delete widget"]);
    await page.press(page.button("Widget menu for Riders"));
    await page.press(page.button("Note menu for About"));
    expect(items()).toEqual(["Note options", "Delete note"]);
    await choose("Widget menu for Riders", "Widget options");
    expect(page.one("[data-widget-head]").getAttribute("aria-expanded")).toBe("true");
    expect(page.all("[data-widget-form]")).toHaveLength(1);
  });

  it("does not lose what is typed when its open editor is asked for again", async () => {
    await show(widget("Riders"));
    await choose("Widget menu for Riders", "Widget options");
    const title = page.all("input").find((input) => input.value === "Riders")!;
    await page.type(title, "Riders by line");
    await choose("Widget menu for Riders", "Widget options");
    expect(page.all("input").some((input) => input.value === "Riders by line")).toBe(true);
  });
});

describe("a deleted widget", () => {
  const three = [widget("Riders"), widget("Lines"), widget("About", "note")];

  it("hands the focus to the row that took its place", async () => {
    await show(...three);
    await choose("Widget menu for Riders", "Delete widget");
    expect(changes).toEqual([[three[1], three[2]]]);
    expect([heads(), focus()]).toEqual([["Lines widget", "About widget"], "Lines widget"]);
  });

  it("hands it to Add widget after the last, a full list's too", async () => {
    await show(...three);
    await choose("Note menu for About", "Delete note");
    expect(focus()).toBe(" Add widget");
    const full = Array.from({ length: MAX_WIDGETS }, (_, i) => widget(`W${i}`));
    await page.render(<Tab key="full" first={full} />);
    expect(page.all("[data-add-widget-row]")).toEqual([]);
    await choose(`Widget menu for W${MAX_WIDGETS - 1}`, "Delete widget");
    expect(focus()).toBe(" Add widget");
  });

  it("hands it to the heading while a new widget is written where Add widget was", async () => {
    await show(widget("Riders"));
    await page.press(page.one("[data-add-widget-row]"));
    await choose("Widget menu for Riders", "Delete widget");
    expect(focus()).toBe("Widgets");
  });

  it("takes its open editor with it", async () => {
    await show(...three);
    await choose("Widget menu for Riders", "Widget options");
    await choose("Widget menu for Riders", "Delete widget");
    expect(page.all("[data-widget-form]")).toEqual([]);
  });
});
