/** Focus back to what opened a surface over the page, or, where that is gone
 * or takes none, to the main region's heading, else the region itself. */
export function handFocusBack(opener: HTMLElement | null): void {
  if (opener?.isConnected) {
    opener.focus();
    if (document.activeElement === opener) return;
  }
  const main = document.querySelector<HTMLElement>("main");
  const target = main?.querySelector<HTMLElement>("h1") ?? main;
  if (target) focusForNow(target);
}

/** Focus an element that is no control, focusable for this landing only:
 * where the focus goes on to when what held it has left the page. */
export function focusForNow(target: HTMLElement): void {
  if (target.hasAttribute("tabindex")) {
    target.focus();
    return;
  }
  target.setAttribute("tabindex", "-1");
  target.focus();
  if (document.activeElement === target) {
    target.addEventListener("blur", () => target.removeAttribute("tabindex"), { once: true });
  } else {
    target.removeAttribute("tabindex");
  }
}
