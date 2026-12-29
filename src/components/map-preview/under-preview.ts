/** Previews on screen. */
let up = 0;

/** Whether a preview lies over the builder. The builder stays mounted under
 * it and hears the same keys, so each of its shortcuts asks this first. */
export const underPreview = (): boolean => up > 0;

/** A preview comes up; the returned function takes it down again. */
export function coverBuilder(): () => void {
  let covering = true;
  up += 1;
  return () => {
    if (covering) up -= 1;
    covering = false;
  };
}
