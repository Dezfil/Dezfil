"use client";

import { useCallback, useState, type Dispatch, type SetStateAction } from "react";
import type { DataTable } from "./api";
import { readApiError } from "./api";
import type { SkippedMember } from "./skipped-members";
import { ErrorNote } from "./ui/ErrorNote";
import { FieldLabel, TextInput } from "./ui/Field";
import styles from "./UrlImportPane.module.css";
import { serverUnreachable } from "./failure-copy";
import { useRuleRefusal } from "./use-instance-rules";
import { plainName } from "@/lib/plain-name";

/** The form as it stands: what is typed, and what became of the import. */
export interface UrlImport {
  url: string;
  name: string;
  nameEdited: boolean;
  busy: boolean;
  error: string | null;
}

export const NO_URL_IMPORT: UrlImport = { url: "", name: "", nameEdited: false, busy: false, error: null };

interface Props {
  /** Fires once per table the import created (container formats can land
   * several); the first one typically closes the hosting dialog. */
  onTableCreated: (table: DataTable) => void;
  /** Container members the import skipped — fires
   * before the first created table. */
  onSkipped?: (skipped: SkippedMember[]) => void;
  /** The import's project context: a filed map's catalog
   * passes its project so the created table files in the same act;
   * absent callers keep today's unfiled imports. */
  projectId?: string | null;
  /** The form's state, where the host keeps it: this pane goes with every
   * look at another source, and what is typed must not. */
  kept?: readonly [UrlImport, Dispatch<SetStateAction<UrlImport>>];
}

/** Derive a table-name suggestion from the URL's file name (display only —
 * the server applies the real naming rules). */
function suggestName(url: string): string {
  try {
    const file = new URL(url).pathname.split("/").filter(Boolean).pop() ?? "";
    const stem = decodeURIComponent(file).replace(/\.[^.]+$/, "");
    return plainName(stem).replace(/^(?=[0-9])/, "t");
  } catch {
    return "";
  }
}

/**
 * The From-URL import form, extracted from AddDataDialog so the
 * add-layer catalog can host the same flow. Behavior is the dialog's,
 * verbatim: URL + optional name, one import action, container skips
 * surfaced before the first created table.
 */
export function UrlImportPane({
  onTableCreated,
  onSkipped,
  projectId = null,
  kept,
}: Props) {
  const own = useState(NO_URL_IMPORT);
  const [{ url, name, nameEdited, busy, error }, setForm] = kept ?? own;
  const change = useCallback((next: Partial<UrlImport>) => setForm((form) => ({ ...form, ...next })), [setForm]);
  // Who may import from links: when the instance's rule holds the person
  // back, the entry is drawn disabled with its sentence. Link datasets
  // already made keep refreshing elsewhere.
  const refusal = useRuleRefusal("imports.links");

  const created = useCallback(
    (table: DataTable) => {
      change({ url: "", name: "", nameEdited: false });
      onTableCreated(table);
    },
    [change, onTableCreated],
  );

  const importUrl = useCallback(async () => {
    if (!url.trim() || busy || refusal) return;
    change({ busy: true, error: null });
    try {
      const response = await fetch("/api/imports/url", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          url: url.trim(),
          ...(name.trim() ? { name: name.trim() } : {}),
          ...(projectId !== null ? { projectId } : {}),
        }),
      });
      if (!response.ok) {
        change({ error: await readApiError(response) });
        return;
      }
      // Container formats answer with every table they created; skips
      // surface first — the first table closes the host.
      const answer = (await response.json()) as DataTable & {
        tables?: DataTable[];
        skipped?: SkippedMember[];
      };
      onSkipped?.(answer.skipped ?? []);
      for (const table of answer.tables ?? [answer]) created(table);
    } catch {
      change({ error: serverUnreachable("start the import") });
    } finally {
      change({ busy: false });
    }
  }, [url, name, busy, refusal, change, created, onSkipped, projectId]);

  return (
    <div className={styles.pane}>
      <label className={styles.field}>
        <FieldLabel>File URL</FieldLabel>
        <TextInput
          tier="place"
          className={styles.mono}
          placeholder="https://… · s3://… · gs://… · az://…"
          value={url}
          spellCheck={false}
          disabled={busy || !!refusal}
          onChange={(e) => {
            change({ url: e.target.value, ...(nameEdited ? {} : { name: suggestName(e.target.value) }) });
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") void importUrl();
          }}
        />
      </label>
      <label className={styles.field}>
        <FieldLabel>Table name</FieldLabel>
        <TextInput
          tier="place"
          className={styles.mono}
          placeholder="derived from the URL"
          value={name}
          spellCheck={false}
          disabled={busy || !!refusal}
          onChange={(e) => change({ name: e.target.value, nameEdited: true })}
          onTakeBack={(old) => change({ name: old, nameEdited: old !== suggestName(url) })}
        />
      </label>
      <div className={styles.urlRow}>
        <button
          className={styles.importBtn}
          onClick={() => void importUrl()}
          disabled={busy || !url.trim() || !!refusal}
        >
          {busy ? "Importing…" : "Import as table"}
        </button>
        {busy && <span className={styles.spinner} aria-hidden />}
      </div>
      {refusal && <p className={styles.hint}>{refusal}</p>}
      {error && (
        <ErrorNote message={error} onDismiss={() => change({ error: null })} />
      )}
      <p className={styles.hint}>
        Reads Parquet, CSV, GeoJSON, Shapefile zips, GeoPackage, and KML/KMZ
        from the address and keeps a copy here. For private buckets, whoever
        runs this server sets up the access.
      </p>
    </div>
  );
}
