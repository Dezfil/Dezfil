import { PublishedNotice } from "./PublishedNotice";

/** A published address that resolves to nothing: the reader's documented
 * presentation, the same for a link taken down and one never issued. */
export function PublishedNotFound() {
  return <PublishedNotice title="Map not found" line="This link is no longer available." />;
}
