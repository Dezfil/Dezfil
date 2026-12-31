/** Loads the document anew at the address the browser shows. Going to that
 * address is no load when it has a "#": the browser then only moves within
 * the page, so such a one is reloaded. */
export function loadAnew(): void {
  const { href } = window.location;
  if (href.includes("#")) window.location.reload();
  else window.location.replace(href);
}
