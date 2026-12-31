"use client";

import type { ReactNode } from "react";
import { TechnicalDetail } from "../ui/ErrorNote";
import { LockIcon } from "../ui/icons";
import { StateBlock } from "../ui/StateCard";
import type { WorkflowStep } from "../workflow-model";
import type { Callout } from "./node-panel-model";
import { otherOwner, ownCopy } from "./whose-results";
import { useWorkflowFacts } from "./workflow-facts";
import styles from "./WorkflowCanvas.module.css";

/** What the API reports about the node, at the top of its panel, and under
 * it that its result is there but not the reader's to see. */
export function NodeCallouts({ step, marks, children }: {
  step: WorkflowStep;
  marks: readonly Callout[];
  /** What can be done about an edit that waits for a run, under its values. */
  children?: ReactNode;
}) {
  const facts = useWorkflowFacts(), owner = otherOwner(facts), mine = ownCopy(step, facts);
  return (
    <>
      {marks.map((c) => (
        <div key={c.key} className={styles.callout} data-tone={c.tone === "plain" ? undefined : c.tone} data-callout={c.key}>
          <b>{c.head}</b>
          {c.body ? ` ${c.body}` : null}
          {c.detail ? <TechnicalDetail detail={c.detail} /> : null}
          {c.changes?.map((ch) => (
            <div key={ch.name} className={styles.changeRow}>
              <span>{ch.name}</span>
              <span className={styles.was} data-plain={ch.plain}>{ch.was}</span>
              <span className={styles.now} data-plain={ch.plain}>{ch.now}</span>
            </div>
          ))}
          {c.key === "edited" && children ? <div className={styles.calloutActions}>{children}</div> : null}
        </div>
      ))}
      {step.conditions.includes("output_unavailable") ? (
        <StateBlock
          icon={<LockIcon />}
          title={mine ? "This result is not in the project" : "You don’t see this result"}
          text={mine
            ? `“${mine.name}” is yours. Add it to the project of this workflow, so that the next steps can read it.`
            : owner ? `It is not shared with you. Ask ${owner}, who owns this workflow.` : "It is not shared with you."}
          data-hidden-result
        />
      ) : null}
    </>
  );
}
