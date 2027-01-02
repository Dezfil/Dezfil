import { COORDINATE_DECIMALS } from "./format";

/** Half of the last decimal a coordinate keeps, and the rounding of the
 * numbers themselves. */
const NEAR = 0.5 * 10 ** -COORDINATE_DECIMALS + 1e-12;

/**
 * Where an answer read back from the compact form is not the answer that was
 * written, as the path to the first difference, or null where it is the same:
 * everything equal, a feature's properties in the same order too, and the
 * coordinates of shapes and label anchors to half of their last decimal.
 */
export function differenceOf(read: unknown, written: unknown, path = "answer", near = false): string | null {
  if (near && typeof read === "number" && typeof written === "number") return Math.abs(read - written) <= NEAR ? null : path;
  if (typeof read !== "object" || typeof written !== "object" || read === null || written === null) return Object.is(read, written) || read === written ? null : path;
  const names = Object.keys(read), expected = Object.keys(written);
  if (Array.isArray(read) !== Array.isArray(written) || names.length !== expected.length) return path;
  for (const [i, name] of expected.entries()) {
    if (path.endsWith(".properties") ? name !== names[i] : !Object.hasOwn(read, name)) return `${path}.${name}`;
    const found = differenceOf((read as Record<string, unknown>)[name], (written as Record<string, unknown>)[name], `${path}.${name}`, near || name === "coordinates" || name === "__anchor");
    if (found) return found;
  }
  return null;
}
