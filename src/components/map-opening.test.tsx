import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MapOpeningProvider, useOpensFramed } from "./map-opening";
import { mountForm } from "./testing/field-host";

/**
 * A layer that was added from another page frames its map once. The address
 * goes on naming the layer, and the page is loaded anew under it.
 */
let form: ReturnType<typeof mountForm>;
let entry: { state: Record<string, unknown> | null; replaceState: (state: Record<string, unknown>) => void };
beforeEach(() => {
  form = mountForm();
  entry = { state: { router: "its own" }, replaceState(state) { this.state = state; } };
  vi.stubGlobal("window", Object.assign(form.document.defaultView!, { history: entry }));
});
afterEach(() => { form.unmount(); vi.unstubAllGlobals(); });

const Opens = () => <p>{useOpensFramed() ? "framed" : "as saved"}</p>;
/** The document is loaded anew on the entry that stands in the history. */
async function load(landed: string | null, framed = false) {
  await form.render(null);
  await form.render(<MapOpeningProvider framed={framed} landed={landed}><Opens /></MapOpeningProvider>);
  return form.one("p").textContent;
}

it("frames the map for a layer that landed on it, and opens at the saved view when it is loaded again", async () => {
  expect(await load("wells")).toBe("framed");
  // It stays so for as long as the page stands.
  await form.render(<MapOpeningProvider framed={false} landed="wells"><Opens /></MapOpeningProvider>);
  expect(form.one("p").textContent).toBe("framed");
  expect(entry.state).toMatchObject({ router: "its own" });
  expect(await load("wells")).toBe("as saved");
  // Another layer, and the same one added from another page again.
  expect(await load("berths")).toBe("framed");
  entry.state = null;
  expect(await load("wells")).toBe("framed");
});

it("frames a map without a view of its own at every load, and no other", async () => {
  for (let i = 0; i < 2; i += 1) expect(await load(null, true)).toBe("framed");
  await load("wells", true);
  expect(await load("wells", true)).toBe("framed");
  expect(await load(null)).toBe("as saved");
});
