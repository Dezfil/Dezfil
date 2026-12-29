import { act, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { installDomHost, type HostElement } from "../../testing/dom-host";
import { AssistantConfirmation } from "../assistant/AssistantConfirmation";
import { PhoneSheetContext } from "./room-for-card";
import { usePhoneSheet, type PhoneSheet } from "./use-phone-sheet";

/**
 * A card that waits for its answer, in the sheet of a small phone: the sheet
 * makes room for the whole of it once, and is the person's again after that.
 */

const TRAMS = { id: "trams", runId: "run", tool: "publish_map", args: {}, confirmation: { target: "Publish trams?", button: "Publish map", consequence: "Anyone with the link can see it." } };
/** The pane's header, and in its panel the box to write in and what else stands
 * around the conversation. */
const HEADER = 46, AROUND = 190;
let host: ReturnType<typeof installDomHost>, root: ReturnType<typeof createRoot>, page: HostElement;
let sheet: PhoneSheet | null, cardHigh: number, undo: () => void;
const sizes = new Set<() => void>();

function Builder({ up, waits }: { up: "assistant" | "tools" | null; waits: boolean }) {
  const now = usePhoneSheet({ helper: up !== null, trouble: "", overMap: "" });
  useLayoutEffect(() => { sheet = now; });
  return (
    <PhoneSheetContext value={up === "assistant" ? now : null}>
      <aside data-assistant-pane><section data-panel><div data-transcript>
        <AssistantConfirmation key={waits ? TRAMS.id : undefined} pending={waits ? TRAMS : null} promptId="words" busy={false} resolve={() => {}} />
      </div></section></aside>
    </PhoneSheetContext>
  );
}
const show = (up: "assistant" | "tools" | null, waits = true) => act(async () => root.render(<Builder up={up} waits={waits} />));
const size = (width: number, height: number) => Object.assign(host.document.documentElement, { clientWidth: width, clientHeight: height });
const turned = (width: number, height: number) => { size(width, height); return act(async () => { host.window.dispatchEvent({ type: "resize" } as never); }); };

beforeEach(() => {
  host = installDomHost();
  size(360, 640);
  page = host.document.createElement("div");
  host.document.body.appendChild(page);
  root = createRoot(page as unknown as Element);
  vi.stubGlobal("ResizeObserver", class {
    constructor(private readonly told: () => void) {}
    // As the browser does, once the page is laid out.
    observe() { sizes.add(this.told); queueMicrotask(() => { if (sizes.has(this.told)) this.told(); }); }
    disconnect() { sizes.delete(this.told); }
  });
  // The host lays nothing out. The conversation has what the sheet leaves it.
  cardHigh = 150;
  const proto = Object.getPrototypeOf(page) as Record<string, unknown>;
  // Until the page is marked as a phone's, its buttons are a mouse's.
  const less = () => (host.document.body.hasAttribute("data-builder-phone") ? 0 : 8), around = () => AROUND - 2 * less();
  const room = () => Math.max(0, parseInt(String(host.document.body.style["--builder-sheet"] ?? "69")) - 24 - HEADER - around());
  const is = (element: unknown, name: string) => (element as HostElement).hasAttribute(name);
  const members: Record<string, PropertyDescriptor> = {
    clientHeight: { get: room }, scrollHeight: { get(this: unknown) { return is(this, "data-panel") ? room() + around() : Math.max(cardHigh, room()); } },
    offsetHeight: { get(this: unknown) { return is(this, "data-card-place") && cardHigh > 0 ? cardHigh - less() : 0; } }, scrollTop: { get: () => 0 },
    scrollTo: { value: () => {} }, getBoundingClientRect: { value(this: unknown) { return { top: is(this, "data-panel") ? HEADER : 0 }; } },
  };
  for (const [name, member] of Object.entries(members)) Object.defineProperty(proto, name, { configurable: true, ...member });
  undo = () => { for (const name of Object.keys(members)) delete proto[name]; };
});
afterEach(() => { act(() => root.unmount()); undo(); host.uninstall(); vi.unstubAllGlobals(); });

it("goes to its highest stop where the middle one can't show the whole card, and back as the pane closes", async () => {
  // 294 of 640: 34 are left for the conversation.
  await show(null);
  expect(sheet!.at, "the pane is not up").toBe(0);
  await show("assistant");
  expect(sheet!.at).toBe(2);
  await show(null);
  expect(sheet!.at).toBe(0);
});
it("stays in the middle, with the map over it, where the whole card shows there", async () => {
  // 410 of 892: 150 are left.
  await turned(390, 892);
  await show("assistant");
  expect(sheet!.at).toBe(1);
  await show(null);
  cardHigh = 151;
  await show("assistant");
  expect(sheet!.at).toBe(2);
});
it("rises for a card that comes in, and when the assistant takes the place of the tools", async () => {
  await show("assistant", false);
  expect(sheet!.at).toBe(1);
  await show("assistant");
  expect(sheet!.at).toBe(2);
  await show("tools");
  await act(async () => sheet!.go(1));
  expect(sheet!.at).toBe(1);
  await show("assistant");
  expect(sheet!.at).toBe(2);
});
it("stays where the person pulls it, until the phone is turned", async () => {
  await show("assistant");
  for (const stop of [1, 0, 1]) {
    await act(async () => sheet!.go(stop));
    expect(sheet!.at).toBe(stop);
  }
  await turned(375, 667);
  expect(sheet!.at).toBe(2);
});
it("measures the card as the phone shows it, also right after it was turned", async () => {
  await turned(700, 390);
  await show("assistant");
  expect(host.document.body.getAttribute("data-builder-phone")).toBe("side");
  cardHigh = 151;
  await turned(390, 892);
  expect(sheet!.at).toBe(2);
});
it("measures the card once the page is drawn again, if the phone was turned while it was not", async () => {
  await turned(390, 892);
  await show("assistant");
  expect(sheet!.at).toBe(1);
  // Hidden, as when the window gets the focus back, nothing has a size.
  cardHigh = 0;
  await turned(360, 640);
  expect(sheet!.at).toBe(1);
  cardHigh = 150;
  await act(async () => { for (const told of sizes) told(); });
  expect(sheet!.at).toBe(2);
});
it("does not come up for a card while it is put away", async () => {
  await show("assistant", false);
  await act(async () => sheet!.go(0));
  await show("assistant");
  expect(sheet!.at).toBe(0);
  await act(async () => sheet!.go(1));
  expect(sheet!.at).toBe(2);
});
