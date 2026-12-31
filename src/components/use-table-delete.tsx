"use client";

import type { ReactNode } from "react";
import type { TableListing } from "./api";
import { DeleteTableDialog } from "./DeleteTableDialog";
import { useDeleteQuestion } from "./use-delete-question";

/** The Data page's question, which says first what reads the table. */
export function useTableDelete(onRemoved: (table: TableListing) => void): {
  ask: (table: TableListing, bin: HTMLElement) => void;
  dialog: ReactNode;
} {
  return useDeleteQuestion<TableListing>((table, { close, gone }) => (
    <DeleteTableDialog
      table={{ id: table.id, name: table.name, rowCount: table.rowCount }}
      onClose={close}
      onDeleted={() => {
        gone();
        onRemoved(table);
      }}
    />
  ));
}
