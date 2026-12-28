import { act, createRef } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRoot } from "react-dom/client";
import type { MapWithLayers } from "@/lib/metadata/maps";
import { installDomHost, type HostElement } from "@/components/testing/dom-host";
import { useBuilderHelpers } from "../BuilderHelpers";
import { PhoneChrome } from "../phone/PhoneChrome";
import { AssistantDoor, type AssistantDoorProps } from "./AssistantDoor";
import { conversation } from "./conversation-store";
import { asked } from "./testing/waiting-pane";

/**
 * The dot on the assistant's button: it stands while something waits on this
 * map, whether the pane is open or not, and the button's name says it to whoever
 * can't see it.
 */

vi.mock("../publish/PublishControl", () => ({ PublishControl: () => <button>Publish</button> }));
vi.mock("next/link", () => ({ default: ({ children, ...rest }: { children: React.ReactNode; href: string }) => <a {...rest}>{children}</a> }));

const door = (over: Partial<AssistantDoorProps> = {}): AssistantDoorProps => ({ open: false, triggerRef: createRef(), triggerProps: { "aria-expanded": false, "aria-controls": "pane" }, onToggle: () => {}, ...over });
const phone = (assistant: AssistantDoorProps) => renderToStaticMarkup(<PhoneChrome map={{ id: "A", name: "Trams", layers: [] } as unknown as MapWithLayers} history={{ canUndo: false, canRedo: false }}
  stale={false} onUndo={() => {}} onRedo={() => {}} assistant={assistant} tools={{ state: { open: false } as never, selectedLayerId: null, hidden: false }} onPublishChange={() => {}} />);
const button = (html: string) => /<button[^>]*data-assistant-door[^>]*>/.exec(html)![0];
const NAMES = [
  [false, false, "Open assistant"], [true, false, "Close assistant"],
  [false, true, "Open assistant, an action is waiting"], [true, true, "Close assistant, an action is waiting"],
] as const;

describe.each([
  ["the header's button", (props: AssistantDoorProps) => renderToStaticMarkup(<AssistantDoor {...props} className="chrome" />), "data-hint"],
  ["the phone's button", phone, "title"],
])("%s", (_which, drawn, hint) => {
  it.each(NAMES)("open %s, waiting %s: is called and hinted %j", (open, waiting, name) => {
    const html = button(drawn(door({ open, waiting })));
    expect(html).toContain(`aria-label="${name}"`);
    expect(html).toMatch(new RegExp(`(?:data-hint|${hint})="${name}"`));
    expect(html.includes("data-waiting")).toBe(waiting);
  });
});

describe("the builder's doors", () => {
  let host: ReturnType<typeof installDomHost>, root: ReturnType<typeof createRoot>, page: HostElement;
  let doors: Record<string, AssistantDoorProps>;
  function Builder({ mapId }: { mapId: string }) { doors[mapId] = useBuilderHelpers(mapId, null).door; return null; }
  beforeEach(async () => {
    conversation.resetForTests(); doors = {};
    // The width the helpers go by: nothing in here moves.
    vi.stubGlobal("MutationObserver", class { observe() {} disconnect() {} });
    vi.stubGlobal("requestAnimationFrame", () => 0); vi.stubGlobal("cancelAnimationFrame", () => {});
    host = installDomHost(); Object.assign(host.window, { matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });
    page = host.document.createElement("div"); host.document.body.appendChild(page);
    root = createRoot(page as unknown as Element);
    await act(async () => root.render(<><Builder mapId="A" /><Builder mapId="B" /></>));
  });
  afterEach(() => { act(() => root.unmount()); host.uninstall(); vi.unstubAllGlobals(); conversation.resetForTests(); });

  it("show it on the map where the action was asked, from its arrival to the last one's end", async () => {
    const seen = () => [doors.A.waiting, doors.B.waiting];
    expect(seen()).toEqual([false, false]);
    await act(async () => { conversation.waits(asked("first", "A")); conversation.waits(asked("second", "A")); conversation.waits(asked("program", null)); });
    expect(seen()).toEqual([true, false]);
    await act(async () => { conversation.waitsNoLonger("run-first"); });
    expect(seen()).toEqual([true, false]);
    await act(async () => { conversation.waitsNoLonger("run-second"); });
    expect(seen()).toEqual([false, false]);
  });
});
