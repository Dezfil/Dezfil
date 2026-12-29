import { registeredName } from "../builder/drawer/operation-form";
import { firstName, ownedByOther, type PersonLabel } from "../sharing/people";
import type { WorkflowStep } from "../workflow-model";
import { effectiveParameters, outputNameOf } from "./graph";

/**
 * Whose results a run makes. On somebody else's workflow a run writes the
 * runner's own copies, in their own space, and leaves the owner's alone, so
 * the question before a run and the node's Output say both. On one's own
 * workflow there is nothing to tell apart, and nothing here says anything.
 */

export interface Whose {
  owner: PersonLabel | null | undefined;
  /** The signed-in person's SQL name, the prefix of what they own. */
  reader: string | null;
}

/** The first name of the workflow's owner where that is someone else. */
export function otherOwner({ owner, reader }: Whose): string | null {
  return ownedByOther(owner, reader) ? firstName(owner.name) : null;
}

/** The step's output where it is the reader's own copy on somebody else's
 * workflow. Without one a step shows the owner's. */
export function ownCopy(step: WorkflowStep, { owner, reader }: Whose): WorkflowStep["output"] {
  return ownedByOther(owner, reader) && step.output?.runner?.sqlName === reader ? step.output : null;
}

/** The dataset the reader's next run of the step writes, as they address
 * it: on somebody else's workflow in their own space, and never the
 * owner's that the step shows. Empty while the step has no name. */
export function writtenDataset(step: WorkflowStep, whose: Whose): string {
  if (!ownedByOther(whose.owner, whose.reader)) return outputNameOf(step);
  const declared = effectiveParameters(step).name;
  const name = ownCopy(step, whose)?.name ?? (typeof declared === "string" && declared.trim() !== "" ? registeredName(declared) : "");
  return name && `${whose.reader}.${name}`;
}

/** Whether a run of these steps is the first to give the reader a copy of
 * any of them. A step the page does not hold yet counts as one. */
export function makesFirstCopy(members: readonly string[], steps: readonly WorkflowStep[], whose: Whose): boolean {
  if (!ownedByOther(whose.owner, whose.reader)) return false;
  return members.some((id) => {
    const step = steps.find((s) => s.id === id);
    return !step || !ownCopy(step, whose);
  });
}

/** What stands under a node's Output on somebody else's workflow: that the
 * result is the reader's own copy, or, for somebody who may run the node and
 * has none, that a run makes one; and that the owner's stays. */
export function copyWords(step: WorkflowStep, whose: Whose, runs: boolean): string | null {
  const first = otherOwner(whose);
  if (first === null) return null;
  const gone = step.conditions.includes("output_missing");
  const copy = gone ? null : ownCopy(step, whose);
  if (!copy && !runs) return null;
  const isTheirs = (output: WorkflowStep["output"] | undefined) => output?.runner?.sqlName === whose.owner?.sqlName;
  const theirs = isTheirs(step.output) ? (gone ? null : step.output) : step.otherOutputs?.find(isTheirs);
  if (copy) {
    return theirs?.name === copy.name
      ? `Your own copy. ${first}’s result has the same name and stays as it is.`
      : `Your own copy. ${first}’s results stay as they are.`;
  }
  return theirs || step.conditions.includes("output_unavailable")
    ? `A run makes your own copy. ${first}’s result stays as it is.`
    : `A run makes your own copy. ${first}’s results stay as they are.`;
}
