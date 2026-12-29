import { firstName } from "./first-name";

/**
 * What a refused change says, wherever it is said: the server's refusal words
 * itself here, and a page that knows the answer beforehand uses the same
 * sentence. A person is called by the first name.
 */

/** Where nothing more can be said: a template, filing into a project,
 * somebody else's run. */
export const PLAIN_REFUSAL = "You can view this but cannot make this change.";

/** Nobody can change it while its owner's account is deactivated. */
export function frozenWords(owner: string, noun: string): string {
  return `${firstName(owner)}’s account is deactivated, so nobody can change this ${noun}.`;
}

/** An act that is the owner's alone. */
export function ownerWords(owner: string, act: string): string {
  return `Only ${firstName(owner)} can ${act}.`;
}

/** Any other change, to a Viewer. */
export function viewerWords(act = "change"): string {
  return `You are a Viewer here, so you can look but not ${act}.`;
}
