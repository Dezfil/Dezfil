"use client";

import { Button } from "../ui/Button";
import { StateCard, StateNews } from "../ui/StateCard";
import { failedWords, type UnsavedChange } from "./unsaved-changes";
import { useWorkflowFacts } from "./workflow-facts";
import { useWorkflowStates, type FailedSave } from "./workflow-states";

function tryAgain({ retry: run, trying: busy }: FailedSave) {
  return run ? <Button busy={busy} keepsFocus onClick={() => { if (!busy) run(); }}>Try again</Button> : undefined;
}

/** The saves that failed and that the page does not send again by itself: a
 * change on the canvas or in a step, and the workflow's name. */
export function SaveCards({ changes }: { changes: readonly UnsavedChange[] }) {
  const { failedSave, failedRename } = useWorkflowStates();
  const { name } = useWorkflowFacts();
  const saveTitle = "Couldn’t save your last change", nameTitle = "Couldn’t save the new name";
  const saveText = failedWords(changes.filter((change) => change.kind !== "name"));
  const nameText = failedRename && (failedRename.reason
    ? `“${failedRename.name}” is not saved. ${failedRename.reason}`
    : `“${failedRename.name}” is not saved. The workflow is still called “${name}”.`);
  return (
    <>
      <StateNews of={failedSave && !failedSave.trying ? "save" : null} urgent words={`${saveTitle}. ${saveText}`} />
      {failedSave ? (
        <StateCard tone="red" data-failed-save title={saveTitle} text={saveText} actions={tryAgain(failedSave)} />
      ) : null}
      <StateNews of={failedRename && !failedRename.trying ? failedRename.name : null} urgent words={`${nameTitle}. ${nameText}`} />
      {failedRename ? (
        <StateCard tone="red" data-failed-rename title={nameTitle} text={nameText} onClose={failedRename.dismiss}
          actions={tryAgain(failedRename)} />
      ) : null}
    </>
  );
}
