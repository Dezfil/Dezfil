"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import type { CustomPalette } from "@/lib/metadata/palettes";
import { failureFacts, readJson } from "./read-failure";
import { serverUnreachable } from "./failure-copy";
import { ErrorNote } from "./ui/ErrorNote";
import { focusForNow } from "./ui/focus-for-now";
import styles from "./palette-undo.module.css";

/** Delete a saved palette, for everybody on the instance. */
export async function deletePalette(palette: CustomPalette): Promise<void> {
  await readJson("delete the palette", `/api/palettes/${encodeURIComponent(palette.name)}`, { method: "DELETE", cache: "no-store" });
}

/** Put it back under the name it had, which the layers it colored still carry.
 * One that is there already came back with an answer that was lost, or by
 * somebody else: that is what was asked for. */
async function putBack({ name, label, stops }: CustomPalette): Promise<CustomPalette> {
  const doing = "put the palette back";
  try {
    return await readJson<CustomPalette>(doing, "/api/palettes", {
      method: "POST", cache: "no-store", headers: { "content-type": "application/json" }, body: JSON.stringify({ name, label, stops }),
    });
  } catch (failure) {
    if (failureFacts(failure)?.status !== 409) throw failure;
    const there = (await readJson<{ custom: CustomPalette[] }>(doing, "/api/palettes", { cache: "no-store" })).custom.find((one) => one.name === name);
    if (!there) throw failure;
    return there;
  }
}

/**
 * What a list of palettes says once one of them was deleted, with Undo. The
 * button that deleted it leaves with its row, so the focus goes on to Undo,
 * and from there to the line that says the palette is back.
 */
export function usePaletteUndo(onBack: (palette: CustomPalette) => void, inPanel = false): { deleted: (palette: CustomPalette) => void; note: ReactNode } {
  const [told, setTold] = useState<{ palette: CustomPalette; back: boolean } | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const line = useRef<HTMLParagraphElement>(null), undo = useRef<HTMLButtonElement>(null), focusNext = useRef(false);
  useEffect(() => {
    if (!focusNext.current) return;
    focusNext.current = false;
    if (undo.current) undo.current.focus();
    else if (line.current) focusForNow(line.current);
  }, [told]);

  const bringBack = async () => {
    if (!told || busy) return;
    setBusy(true);
    setRefusal(null);
    try {
      const palette = await putBack(told.palette);
      focusNext.current = true;
      setTold({ palette, back: true });
      onBack(palette);
    } catch (failure) {
      setRefusal(failure instanceof Error ? failure.message : serverUnreachable("put the palette back"));
    } finally {
      setBusy(false);
    }
  };

  return {
    deleted: (palette) => {
      focusNext.current = true;
      setRefusal(null);
      setTold({ palette, back: false });
    },
    note: told && (
      <>
        <p ref={line} className={inPanel ? styles.panelLine : styles.line} role="status" data-palette-undo>
          {told.palette.label} {told.back ? "is back." : "deleted."}{" "}
          {!told.back && (
            <button ref={undo} type="button" className={styles.undo} aria-disabled={busy || undefined} onClick={() => void bringBack()}>
              Undo
            </button>
          )}
        </p>
        {refusal && <ErrorNote message={refusal} onDismiss={() => setRefusal(null)} />}
      </>
    ),
  };
}
