"use client";

import type { OperationDef } from "@/lib/operations/catalog";
import type { TableListing } from "../api";
import { SqlExcerpt } from "../sql/SqlExcerpt";
import type { NodeMember } from "./graph";
import { NodeCallouts } from "./NodeCallouts";
import { stepFacts, type Fact } from "./node-facts";
import { callouts } from "./node-panel-model";
import { OutputFacts } from "./OutputFacts";
import { PanelPart, ReadsChips } from "./PanelPart";
import { useRunsOffered } from "./view-only";
import styles from "./WorkflowCanvas.module.css";

/**
 * The node panel of whoever reads the canvas and cannot edit it: the parts
 * of the form as names and values, with nothing to press but what a reader
 * may do, and no sentence that asks for a change. It reads only what the
 * page already holds: no columns, and no dry run.
 */
export function NodeFacts({ member, operation, tables }: { member: NodeMember; operation: OperationDef | null; tables: TableListing[] }) {
  const step = member.step;
  const runs = useRunsOffered();
  const { inputs, settings, query } = stepFacts(step, operation);
  const table = step.output ? (tables.find((t) => t.id === step.output!.id) ?? null) : null;
  return (
    <>
      <NodeCallouts step={step} marks={callouts(member, operation, runs)} />
      {inputs.length ? (
        <PanelPart name="Inputs">
          <Facts facts={inputs} />
        </PanelPart>
      ) : null}
      {member.sql && step.reads.length ? (
        <PanelPart name="Reads" count={step.reads.length}>
          <ReadsChips reads={step.reads} />
        </PanelPart>
      ) : null}
      {settings.length || query ? (
        <PanelPart name="Parameters">
          {settings.length ? <Facts facts={settings} /> : null}
          {query ? (
            <dl className={styles.queryFact} data-fact="sql">
              <dt>SQL</dt>
              <dd>
                <SqlExcerpt sql={query} clamped={false} className={styles.query} />
              </dd>
            </dl>
          ) : null}
        </PanelPart>
      ) : null}
      <PanelPart name="Output">
        <OutputFacts step={step} outputName={member.outputName} table={table} />
      </PanelPart>
    </>
  );
}

function Facts({ facts }: { facts: readonly Fact[] }) {
  return (
    <dl className={styles.kvs}>
      {facts.map((fact) => (
        <div key={fact.key} className={styles.kv} data-fact={fact.key}>
          <dt>{fact.name}</dt>
          {fact.sql ? <dd className={styles.kvSql}>{fact.value}</dd> : <dd>{fact.value}</dd>}
        </div>
      ))}
    </dl>
  );
}
