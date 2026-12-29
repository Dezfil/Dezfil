import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { defaultLook } from "@/lib/look";
import { OtherTabsLook } from "../look/OtherTabsLook";
import { SignedIn } from "../sharing/signed-in";
import { installDomHost, type HostElement } from "../testing/dom-host";
import { otherTabs } from "../testing/other-tabs";
import { useLayerPanelMode } from "./layer-panel-mode";

/**
 * How much of a layer's settings the panel shows: read from the document's
 * root, which the workspace is served with, and where its shell puts what the
 * browser's other tabs say for the account signed in.
 */
const SHORT = { ...defaultLook(), layerPanel: "short" };
const Mode = () => <i>{useLayerPanelMode()}</i>;

let host: ReturnType<typeof installDomHost>;
let tabs: ReturnType<typeof otherTabs>;
let container: HostElement;
let root: ReturnType<typeof createRoot>;
/** Who watches the root's attributes; the document host has no observer. */
let watching: Set<() => void>;
const real = globalThis.MutationObserver;
beforeEach(() => {
  host = installDomHost();
  watching = new Set();
  globalThis.MutationObserver = class {
    constructor(private readonly told: () => void) {}
    observe() { watching.add(this.told); }
    disconnect() { watching.delete(this.told); }
  } as unknown as typeof MutationObserver;
  tabs = otherTabs();
  container = host.document.createElement("div");
  host.document.body.appendChild(container);
  root = createRoot(container as unknown as Element);
});
afterEach(() => {
  act(() => root.unmount());
  tabs.uninstall();
  globalThis.MutationObserver = real;
  host.uninstall();
});
/** The workspace of an account, with a layer's settings open in it or not. */
const open = (account: string, layer = true) => act(() => root.render(
  <SignedIn account={{ name: account, sqlName: account }}><OtherTabsLook />{layer && <Mode />}</SignedIn>));
/** Another tab's look arrives, and the browser reports what it changed here. */
const say = (account: string, look: typeof SHORT) => act(() => { tabs.say(account, look); for (const told of watching) told(); });
const attribute = () => host.document.documentElement.getAttribute("data-look-layerpanel");

describe("how much of a layer's settings the panel shows", () => {
  it("is all of them before the page is read, and for an account that never picked", () => {
    expect(renderToStaticMarkup(<Mode />)).toBe("<i>full</i>");
    open("ada");
    expect(container.textContent).toBe("full");
  });

  it("is what the page was served with", () => {
    host.document.documentElement.setAttribute("data-look-layerpanel", "short");
    open("ada");
    expect(container.textContent).toBe("short");
  });

  it("follows another tab's switch for this account, and nobody else's", () => {
    open("ada");
    say("bob", SHORT);
    expect(attribute()).toBeNull();
    say("ada", SHORT);
    expect([attribute(), container.textContent]).toEqual(["short", "short"]);
    say("ada", defaultLook());
    expect([attribute(), container.textContent]).toEqual([null, "full"]);
  });

  it("is right for a layer opened long after another tab's switch", () => {
    open("ada", false);
    say("ada", SHORT);
    open("ada");
    expect(container.textContent).toBe("short");
    open("ada", false);
    say("ada", defaultLook());
    open("ada");
    expect(container.textContent).toBe("full");
  });

  it("takes only that of a look, and stops listening when the workspace goes", () => {
    open("ada");
    say("ada", { ...SHORT, color: "slate" });
    expect(host.document.documentElement.getAttribute("data-look-color")).toBeNull();
    act(() => root.render(null));
    expect([tabs.listening(), watching.size]).toEqual([0, 0]);
  });
});
