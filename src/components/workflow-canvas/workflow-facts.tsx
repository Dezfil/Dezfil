"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { OperationDef } from "@/lib/operations/catalog";
import { firstName, ownedByOther, type PersonLabel } from "../sharing/people";
import type { LastChange } from "../sharing/LastChanged";
import type { EditDrafts } from "./edit-drafts";

/**
 * What the page knows of the workflow as a whole and its parts say: whose it
 * is, who reads it, and what happened to it since it was opened. The canvas
 * and the panel read it here instead of being handed it through every layer.
 */
export interface WorkflowFacts {
  id: string;
  /** The name the server has. */
  name: string;
  owner: PersonLabel | null;
  /** The signed-in person's SQL name, the prefix of what they own. */
  reader: string | null;
  /** The owner's account is deactivated: nobody can change the workflow. */
  ownerDeactivated: boolean;
  operations: readonly OperationDef[];
  /** What is typed into the steps and not on the server. */
  drafts: EditDrafts | null;
  /** A new name that could not be saved. */
  newName: string | null;
  /** Who saved the newer version a save was refused for: undefined while
   * that is being asked, null when it cannot be told. */
  later: LastChange | null | undefined;
  /** Ask it again: somebody may have saved since. */
  askLater: () => void;
}

const UNKNOWN: WorkflowFacts = {
  id: "", name: "", owner: null, reader: null, ownerDeactivated: false, operations: [], drafts: null, newName: null, later: null, askLater: () => {},
};
const WorkflowFactsContext = createContext<WorkflowFacts>(UNKNOWN);

export function WorkflowFactsProvider({ value, children }: { value: WorkflowFacts; children: ReactNode }) {
  return <WorkflowFactsContext.Provider value={value}>{children}</WorkflowFactsContext.Provider>;
}

export function useWorkflowFacts(): WorkflowFacts {
  return useContext(WorkflowFactsContext);
}

/** The first name of the workflow's owner where that is someone else, whose
 * results a run by the reader leaves alone; null on the reader's own. */
export function useOtherOwner(): string | null {
  const { owner, reader } = useWorkflowFacts();
  return ownedByOther(owner, reader) ? firstName(owner.name) : null;
}
