"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { isDeletedActor } from "@/lib/account-actor";
import type { LastChange } from "../sharing/LastChanged";
import { firstName } from "../sharing/people";
import { Button } from "../ui/Button";
import { CopyIcon } from "../ui/icons";
import { StateCard, StateList, StateNews, StateRow } from "../ui/StateCard";
import { useUnsavedNavigation } from "../use-unsaved-navigation";
import { refusedWords, type UnsavedChange } from "./unsaved-changes";
import { useCopied } from "./use-copied";
import { useWorkflowFacts } from "./workflow-facts";
import { useCanvasRecovery } from "./WorkflowRecovery";

/** Who saved the newer version, as far as it can be told. */
function saver(later: LastChange | null | undefined, held: LastChange | null, reader: string | null): { title: string; version: string } {
  const by = later?.lastChangedBy;
  // The workflow moved on with nobody's save: a run took an edit in.
  const same = !!later?.lastChangedAt && later.lastChangedAt === held?.lastChangedAt;
  if (!by || same || isDeletedActor(by)) return { title: "A newer version of this workflow was saved", version: "You get the saved version." };
  if (by.sqlName === reader) return { title: "You saved a newer version of this workflow somewhere else", version: "You get the version you saved somewhere else." };
  const name = firstName(by.name);
  return { title: `${name} saved a newer version of this workflow`, version: `You get the version ${name} saved.` };
}

function CopyText({ text }: { text: string }) {
  const { words, copy } = useCopied("Copy text");
  return <Button onClick={() => void copy(text)} data-copy-text><CopyIcon /> {words}</Button>;
}

/**
 * The page can save nothing more: somebody saved a newer version, or the
 * person may no longer edit. It says who and what is not saved, and before a
 * reload drops that, it asks with the changes one by one.
 */
export function StaleCard({ changes }: { changes: readonly UnsavedChange[] }) {
  const { document, recover, stale } = useCanvasRecovery();
  const { later, askLater, reader } = useWorkflowFacts();
  const [step, setStep] = useState<"told" | "asked" | "failed">("told");
  const [busy, setBusy] = useState(false);
  const [failures, setFailures] = useState(0);
  const [leaving, setLeaving] = useState(false);
  useUnsavedNavigation(stale && !leaving);
  // Ended access is not recovered in place: the page reloads, and the server
  // decides what the person may now see. The guard above lets go first (an
  // effect's cleanup runs before any effect starts), so the browser does not
  // ask a second time.
  useEffect(() => { if (leaving) window.location.reload(); }, [leaving]);

  // The question takes the focus, and gives it back to the button that asked.
  const card = useRef<HTMLDivElement>(null), door = useRef<HTMLButtonElement>(null);
  const before = useRef(step);
  useEffect(() => {
    if (before.current === step) return;
    before.current = step;
    (step === "told" ? door.current : card.current)?.focus();
  }, [step]);

  const ended = document?.accessLost === true;
  const { title, version } = saver(later, document?.recipe ?? null, reader);
  const nothing = changes.length === 0;
  const reload = async () => {
    if (busy) return;
    setBusy(true);
    if (ended) { setLeaving(true); return; }
    try { await recover?.(); }
    catch { setFailures((n) => n + 1); setStep("failed"); }
    finally { setBusy(false); }
  };
  const back = () => { if (!busy) setStep("told"); };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || step === "told") return;
    // Escape on the canvas would let the selected node go.
    event.preventDefault();
    event.stopPropagation();
    back();
  };

  const told = ended ? "You can no longer edit this workflow" : title;
  const news = step === "failed" ? `failed ${failures}` : ended ? "ended" : later === undefined ? null : "stale";
  const failedTitle = "Couldn’t reload", failedText = `Check your connection, then try again.${nothing ? "" : " Your changes are still here."}`;
  return (
    <>
      <StateNews of={news} urgent={step === "failed"} words={step === "failed" ? `${failedTitle}. ${failedText}` : `${told}. ${refusedWords(changes)}`} />
      {step === "failed" ? (
        <StateCard ref={card} tabIndex={-1} onKeyDown={onKeyDown} tone="red" data-stale-recovery="failed" title={failedTitle} text={failedText}
          actions={<>
            <Button onClick={() => void reload()} busy={busy} keepsFocus>Try again</Button>
            <Button variant="quiet" onClick={back} disabled={busy}>Not now</Button>
          </>} />
      ) : step === "asked" && !nothing ? (
        <StateCard ref={card} tabIndex={-1} onKeyDown={onKeyDown} tone="amber" data-stale-recovery="asked" title="Reload and drop your changes?"
          text={`${ended ? "Copy what you want to keep." : version} You lose:`}
          actions={<>
            <Button variant="danger" onClick={() => void reload()} busy={busy} keepsFocus>Drop my changes and reload</Button>
            <Button variant="quiet" onClick={back} disabled={busy}>Not now</Button>
          </>}>
          <StateList label="What you lose">
            {changes.map((change) => (
              <StateRow key={change.id} name={change.name} text={change.facts.join(" ")} action={change.copy ? <CopyText text={change.copy} /> : undefined} />
            ))}
          </StateList>
        </StateCard>
      ) : (
        <StateCard tone="amber" data-stale-recovery="told" title={told} text={refusedWords(changes)}
          actions={<Button ref={door} busy={busy} keepsFocus onClick={() => {
            if (nothing) { void reload(); return; }
            // Somebody may have saved since the refusal.
            askLater();
            setStep("asked");
          }}>{nothing ? "Reload" : "Reload…"}</Button>} />
      )}
    </>
  );
}
