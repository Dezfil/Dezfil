import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { HostElement, HostEvent, installDomHost } from "./dom-host";

/**
 * A form mounted in the node host, with what a browser would add for its
 * fields: what is removed or disabled takes no focus, the focus tells what
 * is around it, and a letter typed or a key pressed reaches React.
 */
export function mountForm() {
  const host = installDomHost();
  const hostFocus = HostElement.prototype.focus;
  // React asks an old browser's way for input events when a field takes the focus here.
  const legacy = HostElement.prototype as unknown as { attachEvent?: () => void; detachEvent?: () => void; select?: () => void };
  legacy.attachEvent = legacy.detachEvent = legacy.select = () => undefined;
  HostElement.prototype.focus = function (this: HostElement) {
    if (!this.isConnected || this.disabled) return;
    hostFocus.call(this);
    this.dispatchEvent(new HostEvent("focusin", { bubbles: true }));
  };
  const main = host.document.createElement("main");
  host.document.body.appendChild(main);
  const root = createRoot(main as unknown as Element);

  /** What React wired on an element: the host has no input events of its own. */
  const props = (element: HostElement) => {
    const key = Object.keys(element).find((name) => name.startsWith("__reactProps$"))!;
    return (element as unknown as Record<string, Record<string, ((event: unknown) => void) | undefined>>)[key];
  };
  const all = (selector: string) => host.document.querySelectorAll(selector);
  const one = (selector: string) => {
    const found = host.document.querySelector(selector);
    if (!found) throw new Error(`nothing matches ${selector}`);
    return found;
  };
  const button = (text: string) => {
    const found = all("button").find((b) => b.textContent === text || b.getAttribute("aria-label") === text);
    if (!found) throw new Error(`no button says ${text}`);
    return found;
  };
  const settle = async () => {
    for (let i = 0; i < 4; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  };
  return {
    document: host.document,
    main,
    all,
    one,
    button,
    props,
    settle,
    render: (node: ReactNode) => act(async () => root.render(node)),
    type: (field: HostElement, value: string) => act(async () => props(field).onChange?.({ target: { value }, currentTarget: { value } })),
    key: (field: HostElement, key: string) => act(async () => props(field).onKeyDown?.({ key, preventDefault() {}, stopPropagation() {}, currentTarget: field, target: field })),
    /** Leave a field, as Tab does: its own blur, and the focus on what comes next. */
    leave: (field: HostElement, next: HostElement) => act(async () => { props(field).onBlur?.({ target: field, currentTarget: field, relatedTarget: next }); next.focus(); }),
    press: (target: HostElement) => act(async () => { target.focus(); target.click(); }),
    /** Where the focus is: a dialog, or the tag that has it. */
    focused: () => {
      const el = host.document.activeElement;
      return el?.getAttribute("role") === "dialog" ? "dialog" : el?.tagName.toLowerCase();
    },
    /** What stands under a field that is wrong: its message, tied to it, or null. */
    wrong: (field: HostElement) => {
      if (field.getAttribute("aria-invalid") !== "true") return null;
      const id = field.getAttribute("aria-describedby")?.split(" ")[0];
      return (id && host.document.querySelector(`[id="${id}"]`)?.textContent) ?? "says nothing";
    },
    unmount: () => {
      act(() => root.unmount());
      HostElement.prototype.focus = hostFocus;
      delete legacy.attachEvent;
      delete legacy.detachEvent;
      delete legacy.select;
      host.uninstall();
    },
  };
}
