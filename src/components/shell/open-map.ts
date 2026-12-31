import { usePathObject } from "./path-model";

/**
 * Whether the page shows an open map, built or only viewed. Its header holds
 * the map's path alone, the project and the map's name: the workspace's name
 * and the section are on every other page, and in the side bar. A map that is
 * still opening, that did not open or that broke has no name to give room to.
 */
export function useOpenMap(path: string | null): boolean {
  const object = usePathObject(path ?? "");
  return object !== null && !object.missing && !!path?.startsWith("/maps/");
}

/** Whether the page shows an item that is open, a map or any other: its name
 * is the last part of the header's path to be cut. */
export function useOpenItem(path: string | null): boolean {
  return usePathObject(path ?? "") !== null;
}
