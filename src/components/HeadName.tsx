"use client";

import { Fragment } from "react";
import { useNarrowWindow } from "./use-narrow-window";

/** A word of so many letters stands on one line of a phone. */
const ONE_LINE = 14;

/** The pieces a name may be broken between: its words, and a long word after
 * "_", "-" and ".". Together they are the name. */
export function nameParts(name: string): string[] {
  const words = name.match(/\S+\s*|\s+/g) ?? [name];
  return words.flatMap((word) => (word.trimEnd().length > ONE_LINE ? word.match(/[^_.-]*[_.-]+|[^_.-]+/g)! : [word]));
}

/** The whole name, which may go on in the next line between its pieces. */
export function BreakableName({ name }: { name: string }) {
  return nameParts(name).map((part, index) => (
    <Fragment key={index}>
      {index > 0 && <wbr />}
      {part}
    </Fragment>
  ));
}

/** The name in the head of a page. In a narrow window it breaks into lines,
 * and a long one without spaces breaks after a sign before it breaks
 * anywhere. */
export function HeadName({ name }: { name: string }) {
  const narrow = useNarrowWindow();
  return narrow ? <BreakableName name={name} /> : name;
}
