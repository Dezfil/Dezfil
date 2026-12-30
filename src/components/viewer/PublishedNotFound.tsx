import { PublishedNotice } from "./PublishedNotice";

/** A published address that resolves to nothing: the reader's documented
 * presentation, the same for a link taken down and one never issued, since
 * the page cannot tell which. Whoever sent the link can. */
export function PublishedNotFound() {
  return <PublishedNotice title="Map not found" line="The link may be old, or the map is no longer shared. Ask whoever sent it to you for a new link." />;
}
