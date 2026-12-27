import { LENGTH_HEADER } from "@/lib/auth/ingress.mjs";

/** The length of a file that a person saves, so that the browser can say how
 * much is still to come. Stated twice: the framework takes the first off as it
 * sends the answer, and the server puts it on again from the second. */
export const savedLength = (size: number) => ({ "content-length": String(size), [LENGTH_HEADER]: String(size) });
