import type { PersonLabel, ProjectRole } from "../sharing/people";

/**
 * What a project's page and the Projects list say of a project: why nobody
 * can add to it, who fills it, who loses it. Pure, so the page, the list and
 * their dialogs say the same.
 */

const theOwners = (owner: PersonLabel | undefined) => (owner ? `${owner.name}’s` : "The owner’s");

/** While the owner's account is deactivated: what nobody can do, and what the
 * reader still can. */
export function readOnlyWords(owner: PersonLabel | undefined, role: ProjectRole): { title: string; text: string } {
  const still = role === "viewer" ? "You can still open the maps." : "You can still open the maps and run the workflows.";
  return {
    title: "Read-only for now.",
    text: `${theOwners(owner)} account is deactivated, so nobody can change their maps and workflows or add to this project. ${still}`,
  };
}

/** Who fills an empty project, for a reader who cannot. */
export function filledBy(owner: PersonLabel | undefined): string {
  return `Maps, workflows and data show up here when ${owner?.name ?? "its owner"} or an Editor adds them.`;
}
