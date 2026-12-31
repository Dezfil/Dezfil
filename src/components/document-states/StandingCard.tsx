"use client";

import { useState } from "react";
import { firstName, type PersonLabel } from "../sharing/people";
import { Button } from "../ui/Button";
import { DuplicateIcon, EyeIcon, PauseIcon } from "../ui/icons";
import { StateCard, StateChip, StateNews } from "../ui/StateCard";
import { noLongerAvailable, WAYS_BACK } from "./no-longer-available";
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
  const { copy, busy, failure, gone, leave, dismiss } = useMakeCopy(noun, id);
  const refused = gone ? { title: noLongerAvailable(noun), text: "No copy was made." } : { title: "Couldn’t make a copy", text: failure };
  const again = { label: "Make a copy", run: () => void copy(), busy };
  const title = "Read-only for now";
  const text = `${owner ? `${firstName(owner.name)}’s` : "The owner’s"} account is deactivated, so nobody can change this ${noun}. An admin can turn the account back on.${still && ` ${still}`}`;
  return (
    <>
      <StateNews of={failure} urgent words={`${refused.title}. ${refused.text}`} />
      {failure ? (
        <StateCard tone="red" data-copy-failed title={refused.title} text={refused.text} onClose={dismiss}
          actions={gone ? <Button onClick={leave}>{WAYS_BACK[noun].back}</Button> : <Button onClick={() => void copy()}>Try again</Button>} />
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
