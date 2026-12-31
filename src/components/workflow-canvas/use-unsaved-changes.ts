"use client";

import { useMemo, useSyncExternalStore } from "react";
import type { LayoutRead } from "./placement";
import type { FlowNode } from "./to-flow";
import { unsavedChanges, type UnsavedChange } from "./unsaved-changes";
import { useWorkflowFacts } from "./workflow-facts";
import { useCanvasRecovery } from "./WorkflowRecovery";

const NONE: UnsavedChange[] = [];
const subscribeNever = () => () => {};
const zero = () => 0;

/** The steps that hold a wrong value nobody could save, as they change. */
export function useHeldBackSteps(): string[] {
  const { drafts } = useWorkflowFacts();
  const version = useSyncExternalStore(drafts?.subscribe ?? subscribeNever, drafts ? () => drafts.version : zero, zero);
  return useMemo(() => {
    void version;
    return [...(drafts?.heldBack().keys() ?? [])];
  }, [drafts, version]);
}

/** What this page holds that the server does not, while `wanted` (a save was
 * refused or failed): it follows every later change here as well. */
export function useUnsavedChanges(nodes: readonly FlowNode[], layout: LayoutRead | null, wanted: boolean): UnsavedChange[] {
  const { document } = useCanvasRecovery();
  const { operations, drafts, newName } = useWorkflowFacts();
  const version = useSyncExternalStore(drafts?.subscribe ?? subscribeNever, drafts ? () => drafts.version : zero, zero);
  const steps = document?.recipe?.steps;
  return useMemo(() => {
    void version;
    return wanted ? unsavedChanges({ nodes, layout, steps: steps ?? [], operations, drafts: drafts ?? undefined, newName }) : NONE;
  }, [drafts, layout, newName, nodes, operations, steps, version, wanted]);
}
