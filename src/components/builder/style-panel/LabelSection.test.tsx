import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import type { LabelStyle, LayerStyle } from "@/lib/style/style";
import type { LabelTone } from "@/lib/style/label-recipe";
import { HostElement, installDomHost } from "../../testing/dom-host";
import { LabelToneContext } from "../label-tone";
import { LabelSection } from "./LabelSection";

it("the halo width control runs from no halo to the widest the style accepts", () => {
  const html = renderToStaticMarkup(
    <LabelSection
      label={{ attribute: "name", size: 12, textPaint: "own", color: { r: 255, g: 255, b: 255, a: 1 }, haloPaint: "own", haloWidth: 3, haloColor: { r: 12, g: 16, b: 24, a: 0.8 } }}
      aggregated={false}
      tiled={false}
      stylingFields={[{ name: "name" }]}
      numericFields={[]}
      count={null}
      setCellLabels={() => {}}
      setLabelAttribute={() => {}}
      patch={() => {}}
    />,
  );
  const halo = html.match(/<input[^>]*aria-label="Halo width"[^>]*>/)?.[0] ?? "";
  expect(halo).toContain('min="0"');
  expect(halo).toContain('max="3"');
  expect(halo).toContain('value="3"');
});

it("an earlier label's halo, read as the pixels it drew, shows two places and keeps its stored width", () => {
  // A width of 1 on a 12 px label stored before the halo meant pixels is
  // read back as 0.1406; the row's value column holds four characters.
  const html = renderToStaticMarkup(
    <LabelSection
      label={{ attribute: "name", size: 12, textPaint: "own", color: { r: 255, g: 255, b: 255, a: 1 }, haloPaint: "own", haloWidth: 0.1406, haloColor: { r: 12, g: 16, b: 24, a: 0.8 } }}
      aggregated={false}
      tiled={false}
      stylingFields={[{ name: "name" }]}
      numericFields={[]}
      count={null}
      setCellLabels={() => {}}
      setLabelAttribute={() => {}}
      patch={() => {}}
    />,
  );
  const row = html.match(/<input[^>]*aria-label="Halo width"[^>]*>(?:<!-- -->)?<span[^>]*>([^<]*)<\/span>/);
  expect(row?.[0]).toContain('value="0.1406"');
  expect(row?.[1]).toBe("0.14");
});

describe("how many labels are shown", () => {
  const said = (over: { tiled?: boolean; count?: { shown: number; total: number; approximate: boolean } | null }) => renderToStaticMarkup(
    <LabelSection label={{ attribute: "name", size: 12, textPaint: "own", color: { r: 0, g: 0, b: 0, a: 1 }, haloPaint: "own", haloWidth: 1, haloColor: { r: 0, g: 0, b: 0, a: 1 } }}
      aggregated={false} tiled={false} stylingFields={[{ name: "name" }]} numericFields={[]} count={null}
      setCellLabels={() => {}} setLabelAttribute={() => {}} patch={() => {}} {...over} />);

  it("says that labels hide where they would overlap", () => {
    expect(said({ count: { shown: 12, total: 40, approximate: true } })).toContain(">Showing up to 12 of 40 labels. Labels that would overlap are hidden.</p>");
  });

  it("counts them alone where none can overlap", () => {
    expect(said({ count: { shown: 0, total: 40, approximate: false } })).toContain(">Showing 0 of 40 labels</p>");
  });

  it("says why a very large layer has no choice, and offers none", () => {
    const html = said({ tiled: true, count: { shown: 12, total: 40, approximate: true } });
    expect(html).toContain(">This layer is too large to choose how many labels are shown.</p>");
    expect(html).not.toMatch(/tiled layer|Label density|Showing/);
  });

  it("offers the rest by what it does: from which zoom, which labels first, and how many at most", async () => {
    const m = mount(following, "light" as LabelTone);
    const reveal = m.reveal();
    expect(reveal.textContent).toBe("More label options");
    expect(m.names()).not.toContain("From zoom");
    await act(async () => reveal.click());
    expect(m.reveal().textContent).toBe("Fewer label options");
    expect(m.names()).toEqual(expect.arrayContaining(["From zoom", "Most labels"]));
    expect(m.names()).not.toContain("Cap");
  });
});

// The two recipes and the colours below are written out here, not read
// from the code under test.
const LIGHT_TEXT = { r: 36, g: 50, b: 48, a: 1 }; // #243230
const PALE_TEXT = { r: 233, g: 236, b: 243, a: 1 }; // #e9ecf3
const WHITE = { r: 255, g: 255, b: 255, a: 1 };
const DARK_HALO = { r: 11, g: 14, b: 20, a: 1 }; // #0b0e14
const RED = { r: 200, g: 40, b: 40, a: 1 }; // #c82828
const NAVY = { r: 16, g: 32, b: 48, a: 1 }; // #102030
const SEA = { r: 20, g: 90, b: 120, a: 0.7 };

/** A label that follows the map, as a map on an Auto basemap stores it:
 * the light fallbacks beside its two choices. */
const following: LabelStyle = {
  attribute: "name", size: 12,
  textPaint: "automatic", color: LIGHT_TEXT,
  haloPaint: "automatic", haloWidth: 1.5, haloColor: WHITE,
};
/** A label whose text and halo are both its own. */
const own: LabelStyle = {
  attribute: "name", size: 12,
  textPaint: "own", color: RED,
  haloPaint: "own", haloWidth: 2.5, haloColor: SEA,
};

const cleanups: (() => void)[] = [];
afterEach(() => { cleanups.splice(0).forEach((cleanup) => cleanup()); });

/** React's own handlers on a mounted element, as the browser would call them. */
function handlers(element: HostElement): Record<string, (e: unknown) => unknown> {
  const key = Object.keys(element).find((k) => k.startsWith("__reactProps$"))!;
  return (element as unknown as Record<string, Record<string, (e: unknown) => unknown>>)[key];
}

/** The section mounted under the tone the builder hands down, every
 * patch, preview and commit it sends kept in order. */
function mount(label: LabelStyle, tone: LabelTone, split = false) {
  const patches: Partial<LayerStyle>[] = [];
  const previews: Partial<LayerStyle>[] = [];
  const commits: Partial<LayerStyle>[] = [];
  const host = installDomHost();
  const container = host.document.createElement("div");
  host.document.body.appendChild(container);
  const root = createRoot(container as unknown as Element);
  cleanups.push(() => { act(() => root.unmount()); host.uninstall(); });
  act(() => root.render(
    <LabelToneContext.Provider value={tone}>
      <LabelSection label={label} aggregated={false} tiled={false} stylingFields={[{ name: "name" }]}
        numericFields={[]} count={null} setCellLabels={() => {}} setLabelAttribute={() => {}}
        patch={(partial) => { patches.push(partial); }}
        {...(split ? {
          onStylePreview: (partial: Partial<LayerStyle>) => { previews.push(partial); },
          onStyleCommit: async (partial: Partial<LayerStyle>) => { commits.push(partial); return true; },
        } : {})} />
    </LabelToneContext.Provider>,
  ));
  const input = (name: string) => {
    const element = container.querySelector(`input[aria-label="${name}"]`) as HostElement | null;
    expect(element, name).not.toBeNull();
    return element!;
  };
  /** The paint's one Automatic switch, on while the text and the halo
   * both follow the map. */
  const paintSwitch = () => {
    const found = container.querySelectorAll("[data-label-paint]");
    expect(found, "one Automatic switch").toHaveLength(1);
    return found[0] as HostElement;
  };
  /** Whether the switch is on, as the control itself holds it. */
  const automatic = () => (paintSwitch() as unknown as { checked: boolean }).checked;
  const toggle = (checked: boolean) => act(() => { handlers(paintSwitch()).onChange({ target: { checked } }); });
  /** What a paint row says beside its control. */
  const rowText = (name: string) => (input(name).parentNode as HostElement).textContent;
  const change = (name: string, value: string) => act(() => { handlers(input(name)).onChange({ target: { value } }); });
  const reveal = () => container.querySelectorAll("button").find((button) => / options$/.test(button.textContent ?? ""))!;
  const names = () => container.querySelectorAll("input").map((one) => one.getAttribute("aria-label"));
  return { patches, previews, commits, reveal, names, input, paintSwitch, automatic, toggle, rowText, change, handlers };
}

const PAINT_ROWS = ["Label color", "Halo width", "Label halo color"];

describe("the paint of a label that follows the map", () => {
  it.each<[LabelTone, string, string]>([
    ["light", "#243230", "#ffffff"],
    ["dark", "#e9ecf3", "#0b0e14"],
  ])("shows the switch on and the paint the map draws over a %s basemap, the rows saying nothing more", (tone, text, halo) => {
    // Stored with the light fallbacks either way: the rows show the tone's paint.
    const { input, paintSwitch, automatic, rowText } = mount(following, tone);
    expect(automatic()).toBe(true);
    expect(paintSwitch().getAttribute("role")).toBe("switch");
    expect((paintSwitch().parentNode as HostElement).textContent).toBe("Automatic (follows the map)");
    expect(input("Label color").value).toBe(text);
    expect(input("Halo width").value).toBe("1.5");
    expect(input("Label halo color").value).toBe(halo);
    for (const row of PAINT_ROWS) expect(rowText(row), row).not.toContain("Automatic");
  });

  it("shows the switch off for a text of the label's own, the halo still following", () => {
    // A label written over the API with only its text of its own.
    const { input, automatic } = mount({ ...following, textPaint: "own", color: RED }, "dark");
    expect(automatic()).toBe(false);
    expect(input("Label color").value).toBe("#c82828");
    expect(input("Label halo color").value).toBe("#0b0e14");
  });

  it("shows the switch off for a halo of the label's own, the text still following", () => {
    const { input, automatic } = mount({ ...following, haloPaint: "own", haloWidth: 2.5, haloColor: SEA }, "dark");
    expect(automatic()).toBe(false);
    expect(input("Label color").value).toBe("#e9ecf3");
    expect(input("Halo width").value).toBe("2.5");
    expect(input("Label halo color").value).toBe("#145a78");
  });

  it("shows the switch off for a label whose text and halo are both its own, the rows saying nothing more", () => {
    const { automatic, rowText } = mount(own, "light");
    expect(automatic()).toBe(false);
    for (const row of PAINT_ROWS) expect(rowText(row), row).not.toContain("Automatic");
  });
});

describe("a change in any paint row makes the text and the halo the label's own", () => {
  it("a text colour, the halo kept as the dark map showed it", () => {
    // The stored fallbacks are the light recipe's; the rows showed the dark one.
    const { patches, change } = mount(following, "dark");
    change("Label color", "#c82828");
    expect(patches.map((p) => p.label)).toEqual([
      { ...following, textPaint: "own", color: RED, haloPaint: "own", haloWidth: 1.5, haloColor: DARK_HALO },
    ]);
  });

  it("a halo width, the text and the halo colour kept as shown", () => {
    const { patches, change } = mount(following, "dark");
    change("Halo width", "2");
    expect(patches.map((p) => p.label)).toEqual([
      { ...following, textPaint: "own", color: PALE_TEXT, haloPaint: "own", haloWidth: 2, haloColor: DARK_HALO },
    ]);
  });

  it("a halo colour, the text and the halo width kept as shown", () => {
    // Just taken back to Automatic: the label still carries its old width
    // until the server answers with the fallbacks, and the row shows 1.5.
    const { patches, change } = mount({ ...following, haloWidth: 2.5, haloColor: SEA }, "dark");
    change("Label halo color", "#102030");
    expect(patches.map((p) => p.label)).toEqual([
      { ...following, textPaint: "own", color: PALE_TEXT, haloPaint: "own", haloWidth: 1.5, haloColor: NAVY },
    ]);
  });

  it("a halo width dragged previews and commits the same captured paint", async () => {
    const { previews, commits, patches, input, handlers } = mount(following, "dark", true);
    const slider = handlers(input("Halo width"));
    act(() => { slider.onPointerDown({}); slider.onChange({ target: { value: "2" } }); });
    await act(async () => { await slider.onPointerUp({}); });
    const expected = { ...following, textPaint: "own", color: PALE_TEXT, haloPaint: "own", haloWidth: 2, haloColor: DARK_HALO };
    expect(previews.map((p) => p.label)).toEqual([expected]);
    expect(commits.map((p) => p.label)).toEqual([expected]);
    expect(patches).toEqual([]);
  });

  it("a halo change over a text of the label's own keeps that text", () => {
    const { patches, change } = mount({ ...following, textPaint: "own", color: RED }, "dark");
    change("Halo width", "2");
    expect(patches.map((p) => p.label)).toEqual([
      { ...following, textPaint: "own", color: RED, haloPaint: "own", haloWidth: 2, haloColor: DARK_HALO },
    ]);
  });

  it("a change to a label already its own keeps its other colours", () => {
    const { patches, change } = mount(own, "dark");
    change("Label halo color", "#102030");
    change("Label color", "#243230");
    expect(patches.map((p) => p.label)).toEqual([
      { ...own, haloColor: { ...NAVY, a: SEA.a } },
      { ...own, color: LIGHT_TEXT },
    ]);
  });
});

describe("the Automatic switch", () => {
  it("turned on, puts the text and the halo back together", () => {
    const { patches, toggle } = mount(own, "dark");
    toggle(true);
    expect(patches.map((p) => p.label)).toEqual([{ ...own, textPaint: "automatic", haloPaint: "automatic" }]);
  });

  it("turned on over a label with one part of its own, puts both back", () => {
    const { patches, toggle } = mount({ ...following, textPaint: "own", color: RED }, "dark");
    toggle(true);
    expect(patches.map((p) => p.label)).toEqual([{ ...following, color: RED, textPaint: "automatic", haloPaint: "automatic" }]);
  });

  it("turned off, keeps the paint the dark map showed as the label's own", () => {
    const { patches, toggle } = mount(following, "dark");
    toggle(false);
    expect(patches.map((p) => p.label)).toEqual([
      { ...following, textPaint: "own", color: PALE_TEXT, haloPaint: "own", haloWidth: 1.5, haloColor: DARK_HALO },
    ]);
  });
});
