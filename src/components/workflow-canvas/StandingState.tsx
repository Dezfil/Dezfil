"use client";

import { useState } from "react";
import { firstName } from "../sharing/people";
import { Button } from "../ui/Button";
import { DuplicateIcon, EyeIcon, PauseIcon } from "../ui/icons";
import { StateCard, StateChip, StateNews } from "../ui/StateCard";
import { useTemplateCanvas } from "./template-canvas";
import { useMakeCopy } from "./use-make-copy";
import { useRunsOffered } from "./view-only";
import { useWorkflowFacts } from "./workflow-facts";

/** Why this canvas cannot be changed, and the way to one that can. */
function Workflow() {
  const { id, owner, ownerDeactivated } = useWorkflowFacts();
  const runs = useRunsOffered();
  const [read, setRead] = useState(false);
  const { copy, busy, failure, dismiss } = useMakeCopy(id);
  const again = { label: "Make a copy", run: () => void copy(), busy };
  const title = "Read-only for now";
  const text = `${owner ? `${firstName(owner.name)}’s` : "The owner’s"} account is deactivated, so nobody can change this workflow. An admin can turn the account back on.${runs ? " You can still run it." : ""}`;
  return (
    <>
      <StateNews of={failure} urgent words={`Couldn’t make a copy. ${failure}`} />
      {failure ? (
        <StateCard tone="red" data-copy-failed title="Couldn’t make a copy" text={failure} onClose={dismiss}
          actions={<Button onClick={() => void copy()}>Try again</Button>} />
      ) : null}
      <StateNews of={ownerDeactivated ? "frozen" : null} words={`${title}. ${text}`} />
      {!ownerDeactivated ? (
        <StateChip icon={<EyeIcon />} action={again} data-standing="view-only">View only</StateChip>
      ) : read ? (
        <StateChip icon={<PauseIcon />} action={again} data-standing="frozen">{title}</StateChip>
      ) : (
        <StateCard icon={<PauseIcon />} data-standing="frozen" title={title} text={text} onClose={() => setRead(true)}
          actions={<Button busy={busy} keepsFocus onClick={() => { if (!busy) void copy(); }}><DuplicateIcon /> Make a copy</Button>} />
      )}
    </>
  );
}

/** What a canvas that cannot be edited says of itself. A template's page has
 * its own way to a copy. */
export function StandingState() {
  return useTemplateCanvas() ? <StateChip icon={<EyeIcon />} data-standing="view-only">View only</StateChip> : <Workflow />;
}
