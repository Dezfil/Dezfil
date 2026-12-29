"use client";

import { useCallback, useState, type ReactNode } from "react";
import type { TableListing } from "./api";
import { DeleteTableDialog } from "./DeleteTableDialog";
import { useCardLanding } from "./use-card-landing";

/**
 * A list's table delete: the dialog that asks first, and where focus goes
 * once the deleted item has left the list.
 */
export function useTableDelete(onRemoved: (table: TableListing) => void): {
  /** Open the dialog for a table, from the button pressed. */
  ask: (table: TableListing, opener: HTMLElement) => void;
  /** The dialog while it is open. */
  dialog: ReactNode;
} {
  const [asking, setAsking] = useState<{ table: TableListing; opener: HTMLElement } | null>(null);
  const landFrom = useCardLanding(asking !== null);

  const ask = useCallback((table: TableListing, opener: HTMLElement) => setAsking({ table, opener }), []);

  const dialog = asking && (
    <DeleteTableDialog
      table={{ id: asking.table.id, name: asking.table.name, rowCount: asking.table.rowCount }}
      onClose={() => setAsking(null)}
      onDeleted={() => {
        landFrom(asking.opener);
        onRemoved(asking.table);
        setAsking(null);
      }}
    />
  );

  return { ask, dialog };
}
