"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { Whisper } from "./save-whisper";
import type { RunRefusal } from "./use-run-confirm";
import type { RunReadFailure } from "./use-workflow-run";

/**
 * What has just happened to the workflow and is not over: the save's line,
 * the saves that failed, the run that did not start or cannot be followed.
 * The screen's own hooks keep each of them; the canvas's corner draws them.
 */

/** A save that failed, and that only a person sends again. */
export interface FailedSave {
  retry: (() => void) | null;
  /** The person asked, and the answer is on its way. */
  trying: boolean;
}

export interface FailedRename extends FailedSave {
  /** The name that is not saved. */
  name: string;
  /** Why, where the server had something against the name itself. */
  reason: string | null;
  dismiss: () => void;
}

export interface WorkflowStates {
  whisper: Whisper | null;
  /** A change on the canvas or in a step. */
  failedSave: FailedSave | null;
  failedRename: FailedRename | null;
  run: {
    refusal: RunRefusal | null;
    dismiss: () => void;
    /** Reads the runs and what stands after them, and says whether the runs
     * were read; starts nothing. */
    look: () => Promise<boolean>;
    failure: RunReadFailure | null;
  };
}

const QUIET: WorkflowStates = {
  whisper: null, failedSave: null, failedRename: null,
  run: { refusal: null, dismiss: () => {}, look: async () => false, failure: null },
};
const WorkflowStatesContext = createContext<WorkflowStates>(QUIET);

export function WorkflowStatesProvider({ value, children }: { value: WorkflowStates; children: ReactNode }) {
  return <WorkflowStatesContext.Provider value={value}>{children}</WorkflowStatesContext.Provider>;
}

export function useWorkflowStates(): WorkflowStates {
  return useContext(WorkflowStatesContext);
}
