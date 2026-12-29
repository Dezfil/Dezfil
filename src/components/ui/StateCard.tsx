"use client";

import { useEffect, useId, useState, type HTMLAttributes, type ReactNode, type Ref } from "react";
import { IconButton } from "./IconButton";
import { WarnIcon, XIcon } from "./icons";
import styles from "./StateCard.module.css";

/**
 * How a document says the state it is in, in one look wherever it stands:
 * a card where there is something to read or to do, a chip for a calm fact,
 * and a mark on the one thing that is not saved.
 *
 * Three tones. Grey: you can look. Amber: your work is not saved. Red:
 * something failed. The tone colours the round icon alone; the words are in
 * full ink and carry the meaning by themselves.
 */

export type StateTone = "grey" | "amber" | "red";

interface StateWords {
  tone?: StateTone;
  /** Drawn in the round; the warning sign when nothing else fits better. */
  icon?: ReactNode;
  title: ReactNode;
  /** One or two sentences under the title. */
  text?: ReactNode;
  /** What stands between the words and the buttons: a list of changes. */
  children?: ReactNode;
  /** The buttons, the one that helps first. */
  actions?: ReactNode;
}

function Words({ icon, title, text, children, actions, titleId }: Omit<StateWords, "tone"> & { titleId: string }) {
  return (
    <>
      <span className={styles.round} aria-hidden="true">
        {icon ?? <WarnIcon />}
      </span>
      <div className={styles.words}>
        <p className={styles.title} id={titleId}>
          {title}
        </p>
        {text ? <p className={styles.text}>{text}</p> : null}
        {children}
        {actions ? <div className={styles.actions}>{actions}</div> : null}
      </div>
    </>
  );
}

type Rest = Omit<HTMLAttributes<HTMLDivElement>, "title" | "children">;

/** The card, floating in a stage's corner. */
export function StateCard({
  tone = "grey",
  onClose,
  className,
  icon,
  title,
  text,
  children,
  actions,
  ...rest
}: StateWords & Rest & {
  /** Given when the card may be put away; without it, it stays. */
  onClose?: () => void;
  ref?: Ref<HTMLDivElement>;
}) {
  const titleId = useId();
  return (
    <div
      role="group"
      aria-labelledby={titleId}
      {...rest}
      className={className ? `${styles.card} ${className}` : styles.card}
      data-state-card
      data-tone={tone}
    >
      <Words icon={icon} title={title} text={text} actions={actions} titleId={titleId}>
        {children}
      </Words>
      {onClose ? <IconButton className={styles.close} action="Close" icon={<XIcon />} onClick={onClose} /> : null}
    </div>
  );
}

/** The same words inside a panel, which is their card already. */
export function StateBlock({ tone = "grey", icon, title, text, children, actions, ...rest }: StateWords & Rest) {
  const titleId = useId();
  return (
    <div role="group" aria-labelledby={titleId} {...rest} className={styles.block} data-state-block data-tone={tone}>
      <Words icon={icon} title={title} text={text} actions={actions} titleId={titleId}>
        {children}
      </Words>
    </div>
  );
}

/** The changes a card lists, one row each. */
export function StateList({ children, label }: { children: ReactNode; label: string }) {
  return (
    <ul className={styles.list} aria-label={label} tabIndex={0} data-state-list>
      {children}
    </ul>
  );
}

export function StateRow({ name, text, action }: { name: ReactNode; text: ReactNode; action?: ReactNode }) {
  return (
    <li>
      <span>
        <b>{name}</b>
        {text}
      </span>
      {action}
    </li>
  );
}

/** A calm fact in one line, with the one thing to do about it beside it. */
export function StateChip({
  icon,
  children,
  action,
  ...rest
}: { icon: ReactNode; children: ReactNode; action?: { label: string; run: () => void; busy?: boolean } } & Rest) {
  return (
    <div {...rest} className={styles.chip} data-state-chip>
      <span className={styles.chipIcon} aria-hidden="true">
        {icon}
      </span>
      <span>{children}</span>
      {action ? (
        <button type="button" className={styles.chipAction} onClick={action.run} disabled={action.busy} aria-busy={action.busy || undefined}>
          {action.label}
        </button>
      ) : null}
    </div>
  );
}

/** What is not saved, marked where it stands. */
export function NotSavedMark({ className }: { className?: string }) {
  return (
    <span className={className ? `${styles.mark} ${className}` : styles.mark} data-unsaved>
      Unsaved
    </span>
  );
}

/**
 * What a card says, said aloud once as it appears. A live region has to be
 * there before its words change, so this stays mounted while cards come and
 * go, and the card itself is no live region: its buttons and its list are not
 * read out with it. A failure interrupts; anything else waits its turn.
 */
export function StateNews({ of, words, urgent = false }: {
  /** What the card is about, null without one. Words that change later, with
   * what is typed, are not said again until this does. */
  of: string | null;
  words: string;
  urgent?: boolean;
}) {
  const [said, setSaid] = useState<{ of: string | null; words: string }>({ of: null, words: "" });
  useEffect(() => {
    if (said.of === of) return;
    const timer = setTimeout(() => setSaid({ of, words }), 0);
    return () => clearTimeout(timer);
  }, [of, said, words]);
  const now = of !== null && said.of === of ? said.words : null;
  return (
    <>
      <span className={styles.news} aria-live="polite" data-state-news>
        {urgent ? null : now}
      </span>
      <span className={styles.news} aria-live="assertive" data-state-news="urgent">
        {urgent ? now : null}
      </span>
    </>
  );
}
