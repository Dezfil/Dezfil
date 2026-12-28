"use client";

import Link from "next/link";
import type { Ref } from "react";
import { PlusIcon } from "@/components/ui/icons";
import gallery from "@/components/gallery.module.css";

/**
 * The list pages' one heading: the page supplies its words and its
 * action, when it has one; the arrangement is shared. A page's total never
 * stands beside the title. The one number the heading draws there is a
 * limit's mark, "n of m", which a page passes only while the limit is set;
 * it stands outside the h1, so the heading's name stays the title. The line
 * is the page's second sentence and appears only when it says something the
 * title cannot; the page decides that with headingLine.
 *
 * Nothing in it moves the toolbar below: what comes later has its room from
 * the start, and what goes leaves its own.
 */
export type ListHeadingAction = {
  label: string;
  /** Gone from sight and from reach, its room kept: the empty list's block
   * holds the page's one button then. */
  away?: boolean;
} & ({ onClick: () => void; disabled?: boolean } | { href: string });

export function ListHeading({
  title,
  titleRef,
  line,
  holdLine = false,
  mark = null,
  note = null,
  action,
}: {
  title: string;
  /** For a page that puts the focus on its title. */
  titleRef?: Ref<HTMLHeadingElement>;
  line: string | null;
  /** The line is one row, cut to its width, and its room stands while its
   * number is on its way. */
  holdLine?: boolean;
  /** Where the instance stands against a limit, while one is set. */
  mark?: string | null;
  /** Why the action is drawn disabled, when a rule holds it back. */
  note?: string | null;
  /** None on a page where nothing is made from the heading. */
  action?: ListHeadingAction;
}) {
  return (
    <div className={gallery.heading} data-list-heading>
      <div>
        <div className={gallery.titleLine}>
          <h1 ref={titleRef} tabIndex={titleRef ? -1 : undefined}>{title}</h1>
          {mark && <span className={gallery.limitMark} data-limit-mark>{mark}</span>}
        </div>
        {holdLine ? (
          <p className={`${gallery.subLine} ${gallery.oneRow}`} aria-hidden={line === null || undefined}>
            {line ?? "\u00a0"}
          </p>
        ) : (
          line && <p className={gallery.subLine}>{line}</p>
        )}
        {note && <p className={gallery.subLine}>{note}</p>}
      </div>
      {action === undefined ? null : "href" in action ? (
        <Link className={gallery.primary} href={action.href} data-away={action.away || undefined}>
          <PlusIcon /> {action.label}
        </Link>
      ) : (
        <button
          type="button"
          className={gallery.primary}
          onClick={action.onClick}
          disabled={action.disabled}
          data-away={action.away || undefined}
        >
          <PlusIcon /> {action.label}
        </button>
      )}
    </div>
  );
}

/** How many of the list the search and the filter leave, before Sort. The
 * place stands empty while they leave everything, so nothing in the toolbar
 * moves while one types. */
export function ListCount({ left, held }: { left: number; held: number }) {
  return (
    <span className={gallery.count} data-list-count>
      {left === held ? null : `${left} of ${held} shown`}
    </span>
  );
}
