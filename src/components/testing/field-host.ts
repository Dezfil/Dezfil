import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { HostElement, HostEvent, installDomHost } from "./dom-host";

/**
 * A form mounted in the node host, with what a browser would add for its
 * fields: what is removed, disabled or hidden takes no focus, the focus tells what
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
    for (let at = this.parentNode; at; at = at.parentNode) if (at instanceof HostElement && at.style.visibility === "hidden") return;
    hostFocus.call(this);
    this.dispatchEvent(new HostEvent("focusin", { bubbles: true }));
  };
  // React follows the selection in a focused field at every key; there is none here.
  (host.window as unknown as { getSelection: () => object }).getSelection = () => ({ anchorNode: null, anchorOffset: 0, focusNode: null, focusOffset: 0 });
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
    /** Type over what a field holds, as a browser reports it: the field holds it first. */
    typeIn: (field: HostElement, value: string) => act(async () => {
      if (host.document.activeElement !== field) field.focus();
      field.value = value;
      props(field).onChange?.({ target: field, currentTarget: field });
    }),
    /** Press a key where the focus is; true when something took it. */
    pressKey: async (key: string, more: object = {}) => {
      const event = Object.assign(new HostEvent("keydown", { bubbles: true, cancelable: true }), { key, ...more });
      await act(async () => { (host.document.activeElement ?? host.document.body).dispatchEvent(event); });
      return event.defaultPrevented;
    },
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
