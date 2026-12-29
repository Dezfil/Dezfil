"use client";

import { useState } from "react";
import type { TableListing } from "../api";
import { formatCount } from "../api";
import { AddToMapDialog, tableSubject } from "../AddToMapDialog";
import { Button } from "../ui/Button";
import type { WorkflowStep } from "../workflow-model";
import { NO_GEOMETRY_LAYER } from "./band-selection";
import { useTemplateCanvas } from "./template-canvas";
import { CopyWords } from "./CopyWords";
import { ownCopy, writtenDataset } from "./whose-results";
import { useWorkflowFacts } from "./workflow-facts";
import { formatRelativeTime } from "../when";
import styles from "./WorkflowCanvas.module.css";

/**
 * The node panel's Output facts with *Add to a map* beside them: the
 * dataset, its rows, its last run (of a node that made none yet the name it
 * will have, and that no run succeeded), and the door to a map for a spatial
 * dataset, unavailable with the reason for a table, absent for an output
 * the listing no longer holds. Outside the panel's inert fieldsets: the
 * action changes a map, never the node, and stays usable while the node
 * waits in a run. On a template's page the output is the template's own
 * result, named as such and never as a run, and no map takes it; in a
 * copy, a result that came with the template says so until its first run.
 * On somebody else's workflow the reader's own copy is named as theirs.
 */
export function OutputFacts({ step, outputName, table }: { step: WorkflowStep; outputName: string; table: TableListing | null }) {
  const [subject, setSubject] = useState<string | null>(null);
  const template = useTemplateCanvas() !== null;
  const whose = useWorkflowFacts();
  const own = ownCopy(step, whose) !== null;
  const dataset = own ? writtenDataset(step, whose) : (step.output?.name ?? outputName);
  return (
    <>
      <dl className={styles.kvs} data-output-facts>
        {dataset ? (
          <div className={styles.kv}>
            <dt>Dataset</dt>
            <dd className={styles.kvSql}>{dataset}</dd>
          </div>
        ) : null}
        {step.output ? (
          <div className={styles.kv}>
            <dt>Rows</dt>
            <dd>{table ? formatCount(table.rowCount) : "not listed"}</dd>
          </div>
        ) : null}
        {/* A result the reader may not see says so at the top of the panel. */}
        {step.conditions.includes("output_unavailable") ? null : (
          <div className={styles.kv}>
            <dt>Last run</dt>
            <dd data-plain data-last-run>{lastRun(step, template)}</dd>
          </div>
        )}
        {own && !step.conditions.includes("output_missing") ? (
          <div className={styles.kv}>
            <dt>Belongs to</dt>
            <dd data-belongs-to>You</dd>
          </div>
        ) : null}
      </dl>
      <CopyWords step={step} />
      {table && !template ? (
        <div data-output-actions>
          <div className={styles.btnRow}>
            <Button
              variant="secondary"
              size="compact"
              disabled={table.geometryColumn === null}
              title={table.geometryColumn === null ? NO_GEOMETRY_LAYER : undefined}
              onClick={() => setSubject(table.qualifiedName)}
              data-add-to-map
            >
              Add to a map
            </Button>
          </div>
          {table.geometryColumn === null ? <p className={styles.help}>{NO_GEOMETRY_LAYER}</p> : null}
        </div>
      ) : null}
      <AddToMapDialog key={subject ?? "<closed>"} subject={tableSubject(subject)} onClose={() => setSubject(null)} />
    </>
  );
}

/** The Last run row: when the output was made, or where it came from when
 * no run made it. */
function lastRun(step: WorkflowStep, template: boolean): string {
  if (step.templateResult) return template ? "the template's result" : "copied from the template";
  return step.lastSuccessAt ? formatRelativeTime(step.lastSuccessAt) : "no successful run";
}
