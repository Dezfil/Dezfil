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
