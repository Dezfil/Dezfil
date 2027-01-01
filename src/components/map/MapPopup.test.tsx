import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { mountForm } from "../testing/field-host";
import type { PopupCard } from "./popup-card";
import { MapPopup, MapTooltip } from "./MapPopup";
import { TooltipsShown } from "./tooltips";
import styles from "./MapCanvas.module.css";

/** The card and the hint, as they reach the page: who they are about first,
 * and every word that can be cut readable whole. */

const popup = (card: PopupCard) =>
  renderToStaticMarkup(<MapPopup pinned={{ x: 100, y: 80, card }} onClose={() => {}} />);

/** What a reader meets, in order. */
const words = (html: string) => html.replace(/<svg.*?<\/svg>/g, "").split(/<[^>]*>/).filter(Boolean);

describe("the card a click opens", () => {
  const card: PopupCard = { layer: "Districts", title: "Mitte", rows: [["population", "Population", "385,748"], ["area_km2", "Area km2", "39.5"]] };

  it("says the layer, the title and the fields, in that order", () => {
    expect(words(popup(card))).toEqual(["Districts", "Mitte", "Population", "385,748", "Area km2", "39.5"]);
  });

  it("is a group named after its place, with its close last", () => {
    const html = popup(card);
    expect(html).toMatch(/^<div [^>]*role="group" aria-label="Mitte"/);
    expect(html.indexOf('aria-label="Close pop-up"')).toBeGreaterThan(html.indexOf("39.5"));
  });

  it("says the layer once where the layer is the title", () => {
    expect(words(popup({ layer: null, title: "Trees", rows: [["height", "Height", "12"]] }))).toEqual(["Trees", "Height", "12"]);
  });

  it("ends under the title where that was the only field", () => {
    const html = popup({ layer: "Districts", title: "Mitte", rows: [] });
    expect(words(html)).toEqual(["Districts", "Mitte"]);
    expect(html).not.toContain(styles.popupRows);
  });

  it("gives a long value whole on pointing at it", () => {
    const long = "a".repeat(300);
    expect(popup({ ...card, rows: [["note", "Note", long]] })).toContain(`title="${long}"`);
  });

  it("shows all of a value at a tap, until the next tap or the next card", async () => {
    const form = mountForm();
    let marked = "Caret";
    const tapped = () => ({ anchorNode: null, anchorOffset: 0, focusNode: null, focusOffset: 0, type: marked });
    Object.assign(form.document.defaultView!, { getSelection: tapped });
    const show = (one: PopupCard, x = 100) => form.render(<MapPopup pinned={{ x, y: 80, card: one }} onClose={() => {}} />);
    const open = () => form.all("[data-whole]").map((el) => el.textContent);
    const tap = async (text: string) => { await form.press(form.all("span").find((el) => el.textContent === text)!); };
    await show(card);
    expect(open()).toEqual([]);
    await tap("385,748");
    await tap("39.5");
    expect(open()).toEqual(["385,748", "39.5"]);
    // The map may move under it, and letters may be marked in it.
    await show(card, 140);
    marked = "Range";
    await tap("39.5");
    expect(open()).toEqual(["385,748", "39.5"]);
    marked = "Caret";
    await tap("385,748");
    expect(open()).toEqual(["39.5"]);
    await show({ ...card, title: "Pankow" });
    expect(open()).toEqual([]);
    form.unmount();
  });

  it("is nothing without a clicked place", () => {
    expect(renderToStaticMarkup(<MapPopup pinned={null} onClose={() => {}} />)).toBe("");
  });
});

describe("the hint under the pointer", () => {
  const hint = <MapTooltip hover={{ x: 0, y: 0, entries: [["name", "Name", "Mitte"], ["population", "Population", "385,748"]] }} />;

  it("lists its fields without a title", () => {
    expect(words(renderToStaticMarkup(hint))).toEqual(["Name", "Mitte", "Population", "385,748"]);
  });

  it("is not there while the page hides the tooltips, and the card of a click is", () => {
    const card = <MapPopup pinned={{ x: 0, y: 0, card: { layer: null, title: "Trees", rows: [] } }} onClose={() => {}} />;
    expect(words(renderToStaticMarkup(<TooltipsShown value={false}>{hint}{card}</TooltipsShown>))).toEqual(["Trees"]);
  });
});
