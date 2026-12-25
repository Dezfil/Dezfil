/** The small page a part stands in, from the part itself. The layout mounts in
 * one go with its page, whose own reference is set after everything inside it
 * has been laid out: too late for the first measure. */
export const pageOf = (part: Element | null): HTMLElement | null => part?.closest<HTMLElement>("[data-viewer-small]") ?? null;
