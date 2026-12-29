import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { closePrivateState } from "../auth/private-state";
import { HostElement, installDomHost } from "../testing/dom-host";
import { CollapsibleSection, ShortPanelProvider } from "./CollapsibleSection";

/**
 * Where the panel's sections start, what a closed one says, and that what a
 * person opened or closed stays theirs until the page is loaded again.
 */
let host: ReturnType<typeof installDomHost>;
let root: ReturnType<typeof createRoot>;
let page: HostElement;
beforeEach(() => {
  host = installDomHost();
  page = host.document.createElement("div");
  host.document.body.appendChild(page);
  root = createRoot(page as unknown as Element);
});
afterEach(() => { act(() => root.unmount()); closePrivateState(); host.uninstall(); });

const SHORT = new Set(["viz", "fill"]);
const show = (openAtFirst: ReadonlySet<string> | null, layer = "roads") => act(() => root.render(
  <ShortPanelProvider value={openAtFirst}>
    <CollapsibleSection layerId={layer} name="fill" label="Fill" set="By type">the fill</CollapsibleSection>
    <CollapsibleSection layerId={layer} name="stroke" label="Outline" set="Single color, 1.2">the outline</CollapsibleSection>
    <CollapsibleSection layerId={layer} name="filters" label="Filters" tally={{ shown: "2", said: "2 filters" }} set="name, year">the filters</CollapsibleSection>
  </ShortPanelProvider>,
));
const head = (label: string) => page.querySelectorAll("button").find((button) => button.textContent.startsWith(label))!;
const press = (label: string) => act(() => { head(label).click(); });
const open = () => page.querySelectorAll("section").filter((section) => section.querySelector("button")!.getAttribute("aria-expanded") === "true")
  .map((section) => section.textContent.replace(/^.*the /, "the "));
/** What a screen reader calls the section's button. */
const called = (element: HostElement): string => element.childNodes
  .map((node) => node instanceof HostElement ? (node.getAttribute("aria-hidden") === "true" ? "" : called(node)) : node.textContent).join("");

describe("the panel's sections", () => {
  it("all start open in the full panel, and say nothing of what is set when closed", () => {
    show(null);
    expect(open()).toEqual(["the fill", "the outline", "the filters"]);
    press("Outline");
    expect(open()).toEqual(["the fill", "the filters"]);
    expect(called(head("Outline"))).toBe("Outline");
  });

  it("start closed in a short panel, but for the ones named, and a closed one says what is set", () => {
    show(SHORT);
    expect(open()).toEqual(["the fill"]);
    expect([called(head("Fill")), called(head("Outline"))]).toEqual(["Fill", "Outline, Single color, 1.2"]);
    press("Outline");
    expect(called(head("Outline"))).toBe("Outline");
    press("Fill");
    expect(called(head("Fill"))).toBe("Fill, By type");
  });

  it("say how many things are inside while closed, in either panel", () => {
    show(null);
    expect(called(head("Filters"))).toBe("Filters");
    press("Filters");
    expect(head("Filters").textContent).toContain("Filters · 2");
    expect(called(head("Filters"))).toBe("Filters, 2 filters");
    show(SHORT);
    expect(called(head("Filters"))).toBe("Filters, 2 filters, name, year");
  });

  it("keep what a person opened or closed, per layer, whichever panel they pick", () => {
    show(null);
    press("Fill");
    show(SHORT);
    // Fill was closed by hand; the two others only start closed.
    expect(open()).toEqual([]);
    press("Outline");
    show(null);
    expect(open()).toEqual(["the outline", "the filters"]);
    show(SHORT, "stops");
    expect(open()).toEqual(["the fill"]);
    show(SHORT);
    expect(open()).toEqual(["the outline"]);
    // The next account on this page starts afresh.
    closePrivateState();
    show(new Set(["viz", "fill"]));
    expect(open()).toEqual(["the fill"]);
  });
});
