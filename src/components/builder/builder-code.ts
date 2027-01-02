/** The builder's code, asked for before a map opens in it: on the Maps page,
 * and while the words of Make a copy are read. A load that failed is asked for
 * again as the builder's page opens. */
export function loadBuilderCode(): Promise<void> {
  return import("./MapBuilder").then(() => {}, () => {});
}
