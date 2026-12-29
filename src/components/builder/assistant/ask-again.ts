import type { AssistantContext } from "@/lib/assistant/context";
import type { RecoveryAction, WaitingAction } from "@/lib/assistant/runs";
import type { ConversationState } from "./conversation-store";
import type { Turn } from "./assistant-turn-state";
import type { PageFacts } from "./talking-about";
import { broke, type PaneFailure } from "./assistant-words";
import { liveTurnShown } from "./turn-views";
import { waitingOn } from "./waiting-turns";

/**
 * Try again: whether a failed reply's question can be asked once more, and
 * about what. Only where asking twice can do nothing twice, and only about the
 * thing it was asked about, as it is now. Pure; the turn hook sends it.
 */

/** What a question was about. Kept with its turn in this tab's memory alone,
 * so a page that was loaded again offers nothing. */
export type About =
  | { page: "builder"; mapId: string; layerId: string | null }
  | { page: "workflow"; recipeId: string; stepId: string | null; runId: string | null }
  | { page: "sql"; draft: string; text?: symbol; selection: string | null };

export function aboutOf(context: AssistantContext | undefined, facts: PageFacts | undefined): About | undefined {
  if (!context) return undefined;
  if (context.page === "builder") return { page: "builder", mapId: context.mapId, layerId: context.selectedLayerId };
  if (context.page === "workflow") return { page: "workflow", recipeId: context.recipeId, stepId: context.selectedStepId, runId: context.lastRunId };
  return { page: "sql", draft: context.draft, selection: context.selection, ...(facts?.page === "sql" ? { text: facts.text } : {}) };
}

/** The same thing in its present state, or null where it is gone: another
 * page, a layer or a node that was removed, another text in the editor, or a
 * selected statement that no longer stands in it as it was. */
export function stillAbout(about: About, context: AssistantContext | undefined, facts: PageFacts | undefined): AssistantContext | null {
  if (about.page === "builder") {
    if (context?.page !== "builder" || context.mapId !== about.mapId) return null;
    if (about.layerId !== null && !(facts?.page === "builder" && facts.layerIds?.includes(about.layerId))) return null;
    return { ...context, selectedLayerId: about.layerId };
  }
  if (about.page === "workflow") {
    if (context?.page !== "workflow" || context.recipeId !== about.recipeId) return null;
    if (about.stepId !== null && !(facts?.page === "workflow" && facts.stepIds?.includes(about.stepId))) return null;
    return { ...context, selectedStepId: about.stepId, lastRunId: context.lastRunId ?? about.runId };
  }
  if (context?.page !== "sql") return null;
  const same = context.draft === about.draft || (about.text !== undefined && facts?.page === "sql" && facts.text === about.text);
  if (!same || (about.selection !== null && !context.draft.includes(about.selection))) return null;
  return { ...context, selection: about.selection };
}

/** Whether the reply broke, and left nothing behind: each action only read, or
 * was refused. One that changed something, was handed to a job, or whose end
 * or effect is not known would perhaps be done twice. */
export function mayAskAgain(failure: PaneFailure | undefined, actions: { status: string; effects?: RecoveryAction["effects"] }[]): boolean {
  return failure !== undefined && broke(failure)
    && actions.every(({ status, effects }) => status === "refused" || (status === "succeeded" && effects?.readOnly === true));
}

export interface AskAgain {
  message: string;
  context: AssistantContext;
  /** The conversation without the failed reply, and that reply with its question. */
  rest: Turn[];
  failed: Turn[];
}

/** What a press would send now, or null where there is no offer: it stands for
 * the last reply alone, while nothing else runs or waits here. */
export function askAgain({ turns, live, busy, recoveryId, waiting }: Pick<ConversationState, "turns" | "live" | "busy" | "recoveryId"> & { waiting: WaitingAction[] },
  context: AssistantContext | undefined, facts: PageFacts | undefined): AskAgain | null {
  const [question, reply] = turns.slice(-2);
  if (!reply?.failure || !reply.about || question.role !== "user" || question.runId !== reply.runId) return null;
  if (busy || recoveryId !== null || liveTurnShown(live)) return null;
  if (waitingOn(context?.page === "builder" ? context.mapId : null, waiting).length > 0) return null;
  const about = stillAbout(reply.about, context, facts);
  return about && { message: question.text, context: about, rest: turns.slice(0, -2), failed: [question, reply] };
}
