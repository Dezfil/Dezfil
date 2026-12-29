import type { PersonLabel, ProjectPersonWire, ProjectRole } from "../sharing/people";
import { activeMembers, namesWithMore } from "../sharing/share-model";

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

/** What a deletion leaves, the same for every project. */
export const ONLY_THE_PROJECT_GOES =
  "Only the project goes. Every map, workflow and dataset in it stays with its owner. Datasets that are also in another project stay there.";

/** Who loses access when a project is deleted, `who` the part that names them.
 * Null when it is nobody: a deactivated person opens nothing already.
 * `people` is undefined while they have not been read. */
export function losesAccess(
  people: readonly ProjectPersonWire[] | undefined,
): { who: string | null; rest: string } | null {
  if (!people) return { who: null, rest: "People it is shared with lose access to it." };
  const members = activeMembers(people);
  if (members.length === 0) return null;
  return {
    who: namesWithMore(members.map((p) => p.name)),
    rest: `${members.length === 1 ? "loses" : "lose"} access to it.`,
  };
}

/** The second press of a delete on the Projects list: what the button reads
 * and its name for a screen reader. */
export function deleteQuestion(
  name: string,
  people: readonly ProjectPersonWire[] | undefined,
): { question: string; label: string } {
  const really = `Really delete ${name}?`;
  const stays = "Every map, workflow and dataset in it stays with its owner.";
  if (!people) {
    return { question: "Delete? Others may lose access", label: `${really} People it is shared with lose access to it. ${stays}` };
  }
  const count = activeMembers(people).length;
  if (count === 0) return { question: "Delete? Its maps and data stay", label: `${really} ${stays}` };
  const lose = count === 1 ? "1 person loses access" : `${count} people lose access`;
  return { question: `Delete? ${lose}`, label: `${really} ${lose} to it. ${stays}` };
}
