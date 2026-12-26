/**
 * The large answers of a map that a signed-in reader's own browser may keep:
 * a layer's inline drawing, and a tile of a layer too large for that. Each goes
 * out under an entity tag and is asked for again on every use, so the server
 * decides each time whether this reader may still have it, and what changed is
 * sent anew. The gate leaves their caching to their routes, and the workspace's
 * requests for them alone may reach the browser's store.
 */
export function keptLayerAnswer(pathname: string, method: string): boolean {
  return (method === "GET" || method === "HEAD") && /^\/api\/layers\/[^/]+\/(?:render|tiles\/[^/]+\/[^/]+\/[^/]+)$/.test(pathname);
}
