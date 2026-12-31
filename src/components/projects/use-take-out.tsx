"use client";

import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { IconFolderMinus } from "../gallery-icons";
import { ErrorNote } from "../ui/ErrorNote";
import { focusForNow } from "../ui/focus-for-now";
import { ProjectNotice } from "./ProjectNotice";
import { putBack } from "./take-out";
import { putBackWords, takenOutWords, takeOutLabel, type PlaceChange, type TakeOutPlace, type TakeOutSubject } from "./take-out-model";
import { TakeOutDialog } from "./TakeOutDialog";

/** What a page tells of something taken out, and by what it is put back. */
interface Told {
  subject: TakeOutSubject;
  text: string;
  undo: { projectId: string; projectName: string; receipt: string } | null;
  /** The page has read its list again since, so what it holds now is news. */
  reread: boolean;
}

/**
 * Taking something out of a project, as every page offers it: the question,
 * the note afterwards and its Undo. The page keeps its own list.
 *
 * Undo is offered while the server gave a receipt for it, and until the page,
 * read again, shows the thing in a project. The server has the last word on
 * both.
 */
export function useTakeOut({ landing, whereNow, onMoved }: {
  /** Where the focus goes on to once what held it is gone. */
  landing: RefObject<HTMLElement | null>;
  /** The projects a thing is in as this page has it now; undefined where the
   * page does not hold it. */
  whereNow: (subject: TakeOutSubject) => readonly string[] | undefined;
  /** It left these projects, or came back to this one: the page changes what
   * it holds and reads it again, and answers whether that worked. */
  onMoved: (subject: TakeOutSubject, change: PlaceChange) => Promise<boolean>;
}): {
  ask: (subject: TakeOutSubject, places: readonly TakeOutPlace[]) => void;
  question: ReactNode;
  note: ReactNode;
} {
  const [asking, setAsking] = useState<{ subject: TakeOutSubject; places: readonly TakeOutPlace[] } | null>(null);
  const [told, setTold] = useState<Told | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  // The button that asked leaves with its card, and Undo with its press. The
  // focus goes on to Undo where there is one, once the question is closed.
  const undoButton = useRef<HTMLButtonElement>(null), focusNext = useRef(false);
  useEffect(() => {
    if (!focusNext.current || asking) return;
    focusNext.current = false;
    if (undoButton.current) undoButton.current.focus();
    else if (landing.current) focusForNow(landing.current);
  }, [asking, told, refusal, landing]);

  const where = told && whereNow(told.subject);
  const moved = !!told?.undo && told.reread && !!where && (told.subject.kind === "dataset" ? where.includes(told.undo.projectId) : where.length > 0);
  const undo = moved ? null : told?.undo ?? null;

  const bringBack = async () => {
    if (!told || !undo || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setRefusal(null);
    const refused = await putBack(undo.projectId, undo.receipt);
    inFlight.current = false;
    focusNext.current = true;
    setBusy(false);
    if (refused === null) {
      setTold({ ...told, text: putBackWords(told.subject.name, undo.projectName), undo: null });
      void onMoved(told.subject, { back: undo.projectId });
      return;
    }
    setRefusal(refused.refusal);
    if (refused.over) setTold(null);
  };

  return {
    ask: (subject, places) => setAsking({ subject, places }),
    question: asking && (
      <TakeOutDialog
        subject={asking.subject}
        places={asking.places}
        onClose={() => setAsking(null)}
        onDone={(place, { projectIds, receipt, refusal: rest }) => {
          const { subject } = asking;
          focusNext.current = true;
          setAsking(null);
          setRefusal(rest);
          const note: Told | null = rest ? null : {
            subject,
            text: takenOutWords(subject.name, place),
            undo: receipt && place.name !== null ? { projectId: place.ids[0], projectName: place.name, receipt } : null,
            reread: false,
          };
          setTold(note);
          void onMoved(subject, { left: projectIds }).then((read) => {
            if (read) setTold((now) => (now === note && now ? { ...now, reread: true } : now));
          });
        }}
      />
    ),
    note: (
      <>
        {refusal && <ErrorNote message={refusal} onDismiss={() => setRefusal(null)} />}
        {told && (
          <ProjectNotice
            note={{ text: told.text }}
            act={undo ? { label: "Undo", busy, onClick: () => void bringBack() } : undefined}
            actRef={undoButton}
            landing={landing}
            onDismiss={() => setTold(null)}
          />
        )}
      </>
    ),
  };
}

/** The button of a card or a row; nothing where this person may not take the
 * thing out of any project. */
export function TakeOutButton({ name, places, onAsk }: { name: string; places: readonly TakeOutPlace[]; onAsk: () => void }) {
  if (places.length === 0) return null;
  const label = takeOutLabel(places);
  return (
    <button
      type="button"
      data-hint={label}
      aria-label={`${label}: ${name}`}
      onClick={(e) => {
        e.stopPropagation();
        onAsk();
      }}
    >
      <IconFolderMinus />
    </button>
  );
}
