"use client";

import type { WorkflowStep } from "../workflow-model";
import { useRunsOffered } from "./view-only";
import { copyWords } from "./whose-results";
import { useWorkflowFacts } from "./workflow-facts";
import styles from "./WorkflowCanvas.module.css";

/** Under a node's Output on somebody else's workflow: that the result is the
 * reader's own copy, or that a run makes one, for a run of one node starts
 * without asking. */
export function CopyWords({ step }: { step: WorkflowStep }) {
  const words = copyWords(step, useWorkflowFacts(), useRunsOffered());
  return words ? <p className={styles.help} data-copy-words>{words}</p> : null;
}
