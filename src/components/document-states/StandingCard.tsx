"use client";

import { useState } from "react";
import { firstName, type PersonLabel } from "../sharing/people";
import { Button } from "../ui/Button";
import { DuplicateIcon, EyeIcon, PauseIcon } from "../ui/icons";
import { StateCard, StateChip, StateNews } from "../ui/StateCard";
import type { DocumentNoun } from "./saver";
import { useMakeCopy } from "./use-make-copy";

/** Why this map or workflow cannot be changed, and the way to one that can. */
export function StandingCard({ noun, id, owner, ownerDeactivated, still = "" }: {
  noun: DocumentNoun;
  id: string;
  owner: PersonLabel | null;
  ownerDeactivated: boolean;
  /** What the reader can go on doing while the owner is deactivated. */
  still?: string;
}) {
  const [read, setRead] = useState(false);
  const { copy, busy, failure, dismiss } = useMakeCopy(noun, id);
  const again = { label: "Make a copy", run: () => void copy(), busy };
  const title = "Read-only for now";
  const text = `${owner ? `${firstName(owner.name)}’s` : "The owner’s"} account is deactivated, so nobody can change this ${noun}. An admin can turn the account back on.${still && ` ${still}`}`;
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
