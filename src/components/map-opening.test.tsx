import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Viewport } from "@/lib/metadata/maps";
import { withBuilderRecovery, type BuilderRecoveryProps, type BuilderSeed } from "./builder/BuilderRecovery";
import { landsWith, MapOpeningProvider, nextDocumentForTests, useOpensFramed } from "./map-opening";
import { installStores } from "./testing/browser-store";
import { mountForm } from "./testing/field-host";

/**
 * A layer that was added from another page frames its map. The address goes
 * on naming the layer, the page is loaded anew under it, and it can be copied
 * for somebody else.
 */
let form: ReturnType<typeof mountForm>;
beforeEach(() => { form = mountForm(); installStores(); nextDocumentForTests(); });
afterEach(() => { form.unmount(); vi.unstubAllGlobals(); });

const POTSDAM: Viewport = { lng: 13.05, lat: 52.4, zoom: 12 }, BERLIN: Viewport = { lng: 13.4, lat: 52.5, zoom: 10 };
const Opens = () => <p>{useOpensFramed() ? "framed" : "as saved"}</p>;
/** The map's page opens, in the document that stands. */
async function open(landed: string | null, view = POTSDAM, framed = false) {
  await form.render(null);
  await form.render(<MapOpeningProvider framed={framed} view={view} landed={landed}><Opens /></MapOpeningProvider>);
  return form.one("p").textContent;
}
/** The same in a document of its own, as after a reload. */
const load: typeof open = (...page) => { nextDocumentForTests(); return open(...page); };

it("frames the map for a layer that was just added, until another view is saved", async () => {
  landsWith("wells");
  expect(await open("wells")).toBe("framed");
  // Loaded anew before the view is saved, as on a phone, which saves none.
  expect(await load("wells")).toBe("framed");
  expect(await open("wells")).toBe("framed");
  expect(await load("wells", BERLIN)).toBe("as saved");
  expect(await open("wells", BERLIN)).toBe("as saved");
  expect(await load("wells", { ...POTSDAM, pitch: 30 })).toBe("as saved");
});

it("frames it also where the way there loads a new document", async () => {
  landsWith("wells");
  expect(await load("wells")).toBe("framed");
  expect(await load("wells", BERLIN)).toBe("as saved");
});

it("goes on as it opened while the page stands", async () => {
  landsWith("wells");
  await open("wells");
  await form.render(<MapOpeningProvider framed={false} view={BERLIN} landed="wells"><Opens /></MapOpeningProvider>);
  expect(form.one("p").textContent).toBe("framed");
});

it("frames it where the tab keeps nothing, as long as the document stands", async () => {
  vi.stubGlobal("sessionStorage", { getItem() { throw new Error("refused"); }, setItem() { throw new Error("refused"); } });
  landsWith("wells");
  expect(await open("wells")).toBe("framed");
  expect(await load("wells")).toBe("as saved");
});

it("opens at the saved view for whoever has the address from somebody else", async () => {
  expect(await open("wells")).toBe("as saved");
  // Another layer was added meanwhile.
  landsWith("berths");
  expect(await open("wells")).toBe("as saved");
  expect(await open("berths")).toBe("framed");
  // Another tab.
  installStores();
  expect(await load("berths")).toBe("as saved");
});

it("knows each of several maps that got a layer", async () => {
  landsWith("wells");
  await open("wells");
  landsWith("berths");
  await open("berths", BERLIN);
  expect(await load("wells")).toBe("framed");
  expect(await load("berths", BERLIN)).toBe("framed");
  expect(await load("berths", POTSDAM)).toBe("as saved");
});

it("frames a map without a view of its own at every load, and no other", async () => {
  for (let i = 0; i < 2; i += 1) expect(await load(null, POTSDAM, true)).toBe("framed");
  expect(await load("wells", POTSDAM, true)).toBe("framed");
  expect(await load(null)).toBe("as saved");
});

/** Reload on the card of a map that somebody else changed: a new editor in
 * the page that stands. */
it.each([["for a new layer", false], ["without a view of its own", true]])("does not frame a map anew that opened framed %s, once it has another view", async (_, framed) => {
  let recover!: (view: Viewport) => void;
  const Editor = withBuilderRecovery(({ onRecovered }: BuilderRecoveryProps) => {
    recover = (viewport) => onRecovered?.({ map: { viewport }, renders: {} } as unknown as BuilderSeed);
    return <Opens />;
  });
  landsWith("wells");
  await form.render(<MapOpeningProvider framed={framed} view={POTSDAM} landed="wells"><Editor /></MapOpeningProvider>);
  expect(form.one("p").textContent).toBe("framed");
  await act(async () => recover(POTSDAM));
  expect(form.one("p").textContent).toBe("framed");
  await act(async () => recover(BERLIN));
  expect(form.one("p").textContent).toBe("as saved");
});
