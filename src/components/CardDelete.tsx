"use client";

import { IconTrash } from "./gallery-icons";
import gallery from "./gallery.module.css";

/** The bin on a card or a row of the Data, Maps, Workflows and Projects
 * pages. It deletes nothing: a press opens the page's question about the item
 * (`use-delete-question.tsx`). */
export function CardDelete({ label, hint, disabled = false, onAsk }: {
  label: string;
  hint: string;
  /** True while something else is done to the item. */
  disabled?: boolean;
  /** Handed the button, where the focus returns to. */
  onAsk: (bin: HTMLButtonElement) => void;
}) {
  return (
    <button
      className={gallery.deleteAct}
      data-card-delete
      disabled={disabled}
      data-hint={hint}
      aria-label={label}
      onClick={(event) => {
        event.stopPropagation();
        onAsk(event.currentTarget);
      }}
    >
      <IconTrash />
    </button>
  );
}
