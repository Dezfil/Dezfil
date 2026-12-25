"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { DataTable } from "../api";
import { skippedNotice, skipTone, type SkippedMember } from "../skipped-members";
import type { NoticeTone } from "../use-transient-notice";
import { uploadSettleNotice } from "../upload-settle-notice";
import { useUploadQueue, type UploadQueue } from "../use-upload-queue";

/** How long the line that something is ready stays under Add data. */
const READY_MS = 6000;

/**
 * Add data on the SQL page: whether its dialog is open, the batch of files,
 * which goes on after the dialog is closed, and the one note under the
 * button that says what became of an import. A settled batch is told in the
 * words of the Data page, and closes the dialog or not as it does there.
 */
export function useConsoleImports({
  refresh,
  invalidate,
}: {
  /** The list of tables may have changed. */
  refresh: () => void;
  /** A table of this name is new: what was known of its columns is not. */
  invalidate: (name: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState<{ text: string; tone: NoticeTone } | null>(null);
  // An import that left something out has said so: that its datasets are
  // ready does not take the place of it.
  const skipped = useRef(false);
  useEffect(() => {
    if (note?.tone !== "ok") return;
    const timer = setTimeout(() => setNote(null), READY_MS);
    return () => clearTimeout(timer);
  }, [note]);

  // The batch settles long after the render that started it.
  const openNow = useRef(open);
  const queueNow = useRef<UploadQueue | null>(null);
  const uploadQueue = useUploadQueue({
    onFileImported: refresh,
    onListingStale: refresh,
    onSettled: (report) => {
      refresh();
      const { text, clean, tone } = uploadSettleNotice(report);
      const said = text === null ? null : { text, tone };
      if (!openNow.current) {
        // Closed during the upload: this is the only account of it now, and
        // the settled batch is dropped so the next open starts fresh.
        setNote(said);
        queueNow.current?.reset();
      } else if (clean) {
        setOpen(false);
        setNote(said);
      }
      // Any other batch keeps the dialog open, its notes readable there.
    },
  });
  useEffect(() => {
    openNow.current = open;
    queueNow.current = uploadQueue;
  });

  /** Closing stops the files that have not started, and says so. */
  const close = useCallback(() => {
    const queue = queueNow.current;
    const stopped = queue?.dismiss() ?? 0;
    if (stopped > 0) {
      setNote({
        text: stopped === 1 ? "Stopped. 1 queued file was not started." : `Stopped. ${stopped} queued files were not started.`,
        tone: "ok",
      });
    }
    if (queue?.current().settled) queue.reset();
    setOpen(false);
  }, []);

  return {
    note,
    dismissNote: () => setNote(null),
    begin: () => {
      skipped.current = false;
      setOpen(true);
    },
    /** What the page hands its Add data dialog. */
    dialog: {
      open,
      uploadQueue,
      onClose: close,
      onTableCreated: (table: DataTable) => {
        refresh();
        invalidate(table.name);
        close();
        if (!skipped.current) setNote({ text: `${table.name} is ready.`, tone: "ok" });
      },
      onPostgisTableCreated: (table: { name: string }) => {
        refresh();
        invalidate(table.name);
      },
      onSkipped: (members: SkippedMember[]) => {
        skipped.current = members.length > 0;
        setNote(members.length ? { text: skippedNotice(members), tone: skipTone(members) } : null);
      },
    },
  };
}
