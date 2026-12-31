"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import type { PgConnection } from "@/lib/metadata/connections";
import type { DataTable } from "@/lib/metadata/tables";
import { formatCount, readApiError } from "@/components/api";
import { counted } from "@/lib/counted";
import { GeometryIcon, IconRefresh, geometryKind } from "@/components/gallery-icons";
import { Spinner } from "@/components/Spinner";
import { AsyncState, useAsync } from "@/components/ui/AsyncState";
import { IconButton } from "@/components/ui/IconButton";
import { ItemNotFound } from "@/components/ItemNotFound";
import { ErrorNote } from "@/components/ui/ErrorNote";
import { WarnIcon, XIcon } from "@/components/ui/icons";
import { AddDataDialog } from "@/components/AddDataDialog";
import { BackLink } from "@/components/BackLink";
import { skippedNotice, skipTone } from "@/components/skipped-members";
import { uploadSettleNotice } from "@/components/upload-settle-notice";
import type { NoticeTone } from "@/components/use-transient-notice";
import { useUploadQueue, type UploadQueue } from "@/components/use-upload-queue";
import { RuledConnectionForm } from "./RuledConnectionForm";
import { contributePath, releasePath } from "@/components/shell/path-model";
import { PlainCrumbTail } from "@/components/shell/PlainCrumbTail";
import { ConnectionMenu } from "./ConnectionMenu";
import { ConnectionStatus } from "./ConnectionStatus";
import {
  fetchConnections,
  fetchSnapshots,
  lastCheckLabel,
  encryptionLabel,
  serverAddress,
  shortServerVersion,
} from "./connection-view";
import { cancelRefresh, dismissRefresh, startRefresh } from "../table-page/refresh-runs";
import { refreshSequentially } from "./refresh-sequentially";
import { SnapshotRefreshNote, wasRefused } from "./SnapshotRefreshNote";
import { useSnapshotRefreshes } from "./use-snapshot-refreshes";
import { formatExactTime, formatRelativeTime } from "../when";
import styles from "./ConnectionDetail.module.css";

interface PageData {
  connection: PgConnection;
  snapshots: DataTable[];
}

/** Cancel abandons the wait; the server was not asked to stop,
 * which is out of scope, and that one surprise is named here once. */
const CANCELLED_NOTICE =
  "Refresh cancelled. A refresh already running on the server may still finish.";

/** Null where the person has no such connection. */
async function fetchPage(id: string): Promise<PageData | null> {
  const connections = await fetchConnections();
  const connection = connections.find((item) => item.id === id);
  if (!connection) return null;
  return { connection, snapshots: await fetchSnapshots(id) };
}

function storedString(value: unknown): string | null {
  return typeof value === "string" && value ? value : null;
}

function storedNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function ConnectionDetail({ id }: { id: string }) {
  const router = useRouter();
  const { state, retry } = useAsync(() => fetchPage(id), id);
  const read = state.status === "ready" ? state.value : null;
  const [savedConnection, setSavedConnection] = useState<PgConnection | null>(null);
  const [savedSnapshots, setSavedSnapshots] = useState<DataTable[] | null>(null);
  const [checking, setChecking] = useState(false);
  const [testingError, setTestingError] = useState<string | null>(null);
  const [refreshingAll, setRefreshingAll] = useState(false);
  // A plain sentence is said quietly; a settled upload carries its tone,
  // and a warning or failure takes the failure note.
  const [notice, setNotice] = useState<string | { text: string; tone: NoticeTone } | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  // Import tables opens the Add data dialog HERE: no
  // navigation, and closing it leaves this page current. The file batch is
  // host-owned: an in-flight file survives the dialog and reports its
  // outcome on this page.
  const [addOpen, setAddOpen] = useState(false);
  const addOpenRef = useRef(addOpen);
  useEffect(() => {
    addOpenRef.current = addOpen;
  }, [addOpen]);
  const skipped = useRef(false);
  const uploadQueueRef = useRef<UploadQueue | null>(null);
  const runAbort = useRef<AbortController | null>(null);
  const snapshotsReadSeq = useRef(0);
  const refreshSnapshots = useCallback(async () => {
    const seq = ++snapshotsReadSeq.current;
    try {
      const fresh = await fetchSnapshots(id);
      // An older read must not clobber a newer one (or a just-applied
      // import a newer read already carries).
      if (seq === snapshotsReadSeq.current) setSavedSnapshots(fresh);
    } catch {
      // The applied import stays visible; the reconciling read failing is
      // worth a sentence, not a lost row.
      setNotice("The snapshot list could not be re-read; showing what landed.");
    }
  }, [id]);
  const settleQueueForClose = useCallback(() => {
    const queue = uploadQueueRef.current;
    if (!queue) return;
    const stopped = queue.dismiss();
    if (stopped > 0) {
      setNotice(
        stopped === 1
          ? "Stopped. 1 queued file was not started."
          : `Stopped. ${stopped} queued files were not started.`,
      );
    }
    if (queue.current().settled) queue.reset();
  }, []);
  const uploadQueue = useUploadQueue({
    onSettled: (report) => {
      const { text, clean, tone } = uploadSettleNotice(report);
      if (addOpenRef.current) {
        if (clean) {
          setAddOpen(false);
          setNotice(text === null ? null : { text, tone });
        }
      } else {
        setNotice(text === null ? null : { text, tone });
        uploadQueueRef.current?.reset();
      }
    },
  });
  useEffect(() => {
    uploadQueueRef.current = uploadQueue;
  }, [uploadQueue]);
  const closeAddDialog = useCallback(() => {
    settleQueueForClose();
    setAddOpen(false);
  }, [settleQueueForClose]);

  const syncConnection = useCallback(async () => {
    const latest = (await fetchConnections()).find((item) => item.id === id);
    if (latest) setSavedConnection(latest);
  }, [id]);
  const rows = useSnapshotRefreshes(savedSnapshots ?? (read?.snapshots ?? []), {
    reread: useCallback(() => void refreshSnapshots(), [refreshSnapshots]),
    // A status-read failure does not change the refresh result already shown.
    onEnded: useCallback(() => void syncConnection().catch(() => {}), [syncConnection]),
  });

  // The shell's path model (on the road): the page contributes its name —
  // the plain tail renders, it never contributes — and re-contributes
  // after a rename; leaving releases it.
  const pathname = usePathname();
  const loadedName =
    read ? (savedConnection ?? read.connection).name : null;
  useEffect(() => {
    if (loadedName === null) return;
    contributePath(pathname, { name: loadedName, projectId: null });
    return () => releasePath(pathname);
  }, [pathname, loadedName]);

  if (state.status === "ready" && !read) return <div className={styles.screen}><ItemNotFound kind="connection" /></div>;
  if (!read) {
    return (
      <div className={styles.screen}>
        <Link className={styles.back} href="/connections">‹ Connections</Link>
        <AsyncState state={state} onRetry={retry} pendingLabel="Reading connection…">
          {() => null}
        </AsyncState>
      </div>
    );
  }

  const connection = savedConnection ?? read.connection;
  const snapshots = rows.map((row) => row.table);
  const refreshBlocked = connection.status === "failing";

  const test = async () => {
    setChecking(true);
    setTestingError(null);
    try {
      const response = await fetch(`/api/connections/postgis/${id}/test`, {
        method: "POST",
      });
      if (!response.ok) throw new Error(await readApiError(response));
      setSavedConnection((await response.json()) as PgConnection);
    } catch (error) {
      setTestingError(
        error instanceof Error ? error.message : "The connection test failed.",
      );
      try {
        await syncConnection();
      } catch {
        // The API sentence remains visible if the status follow-up cannot load.
      }
    } finally {
      setChecking(false);
    }
  };

  const refreshAll = async () => {
    const controller = new AbortController();
    runAbort.current = controller;
    setRefreshingAll(true);
    await refreshSequentially(snapshots, startRefresh, undefined, controller.signal);
    runAbort.current = null;
    setRefreshingAll(false);
  };

  // Cancelled is not failed: the rows return to their stored facts, and the
  // list is read again for whatever the server finished anyway.
  const cancel = (ids: readonly string[]) => {
    for (const each of ids) cancelRefresh(each);
    setNotice(CANCELLED_NOTICE);
    void refreshSnapshots();
  };

  const cancelRefreshes = () => {
    runAbort.current?.abort();
    cancel(rows.filter(({ run }) => run?.outcome === null).map(({ table }) => table.id));
  };

  const remove = async () => {
    const response = await fetch(`/api/connections/postgis/${id}`, {
      method: "DELETE",
    });
    if (!response.ok && response.status !== 404) {
      setTestingError(await readApiError(response));
      return;
    }
    router.push("/connections");
  };

  return (
    <div className={styles.screen}>
      <PlainCrumbTail name={connection.name} />

      <header className={styles.detailHead}>
        <BackLink href="/connections" label="Back to Connections" />
        <span className={styles.logoTile}>
          {/* eslint-disable-next-line @next/next/no-img-element -- static SVG, PostgreSQL elephant mark (see NOTICE) */}
          <img src="/logos/postgresql.svg" alt="" />
        </span>
        <div className={styles.title}>
          <div className={styles.titleLine}>
            <h1>{connection.name}</h1>
            <ConnectionStatus connection={connection} checking={checking} />
          </div>
          <p title={serverAddress(connection)}>{serverAddress(connection)}</p>
          <small>
            {connection.status === "failing"
              ? connection.lastCheckError ?? "The last connection check failed."
              : connection.status === "no_postgis"
                ? "Connected. PostGIS is not installed."
                : connection.status === "never_checked"
                  ? "This connection has never been checked."
                  : `Last checked ${lastCheckLabel(connection)}`}
          </small>
        </div>
        <div className={styles.headActions}>
          <button
            className={styles.importButton}
            type="button"
            onClick={() => {
              skipped.current = false;
              setAddOpen(true);
            }}
          >
            Import tables
          </button>
          <button
            className={styles.testButton}
            type="button"
            disabled={checking}
            onClick={() => void test()}
          >
            {checking ? "Testing" : "Test now"}
          </button>
          <ConnectionMenu
            connection={connection}
            snapshotCount={snapshots.length}
            showImport={false}
            onDelete={() => void remove()}
            onCopied={(address) => setNotice(`Copied ${address}`)}
          />
        </div>
      </header>

      {testingError ? (
        <ErrorNote message={testingError} onDismiss={() => setTestingError(null)} />
      ) : null}
      {notice === null ? null : typeof notice === "string" || notice.tone === "ok" ? (
        <p className={styles.notice} role="status">{typeof notice === "string" ? notice : notice.text}</p>
      ) : (
        <ErrorNote tone={notice.tone} message={notice.text} onDismiss={() => setNotice(null)} />
      )}

      <div className={styles.detailGrid}>
        <div className={styles.mainColumn}>
          <section className={styles.card}>
            <div className={styles.cardHead}>
              <h2>Snapshots</h2>
              <span>{snapshots.length ? `${snapshots.length} table${snapshots.length === 1 ? "" : "s"} in your workspace` : ""}</span>
              <span className={styles.cardHeadActions}>
                <button
                  className={styles.refreshAll}
                  type="button"
                  data-busy={refreshingAll || undefined}
                  disabled={!snapshots.length || refreshBlocked || refreshingAll}
                  onClick={() => void refreshAll()}
                >
                  <IconRefresh /> {refreshingAll ? "Refreshing" : "Refresh all"}
                </button>
                {refreshingAll ? (
                  <button
                    className={styles.refreshAll}
                    type="button"
                    onClick={cancelRefreshes}
                  >
                    Cancel
                  </button>
                ) : null}
              </span>
            </div>
            {refreshBlocked ? (
              <div className={styles.blocked} role="alert">
                <WarnIcon />
                Refresh is blocked until the connection works: {connection.lastCheckError ?? "The connection is failing."}
              </div>
            ) : connection.status === "no_postgis" ? (
              <div className={styles.warning}>
                <WarnIcon />
                PostGIS is not installed on this server. Attribute tables can still be imported.
              </div>
            ) : null}
            {snapshots.length ? (
              <div className={styles.snapshotList}>
                {rows.map(({ table: snapshot, run }) => {
                  const refreshing = run?.outcome === null;
                  const params = snapshot.sourceParams;
                  const schema = storedString(params?.schema);
                  const table = storedString(params?.table);
                  const filter = storedString(params?.filter);
                  const limit = storedNumber(params?.limit);
                  return (
                    <div className={styles.snapshotRow} key={snapshot.id}>
                      <span className={styles.geometry}>
                        <GeometryIcon kind={geometryKind(snapshot.geometryType, snapshot.geometryColumn)} />
                      </span>
                      <span className={styles.snapshotMain}>
                        <b>{snapshot.name}</b>
                        <small>
                          from <code>{schema && table ? `${schema}.${table}` : "stored source"}</code>
                          {filter ? <span>WHERE {filter}</span> : null}
                          {limit !== null ? <span>LIMIT {formatCount(limit)}</span> : null}
                        </small>
                      </span>
                      <span className={styles.snapshotMeta}>
                        {refreshing ? (
                          <span className={styles.rowBusy} role="status">
                            <Spinner size={10} /> refreshing…
                          </span>
                        ) : run && wasRefused(run) ? (
                          <span data-failed>refresh failed</span>
                        ) : (
                          <>{counted(snapshot.rowCount, "row")} · refreshed {snapshot.importedAt ? formatRelativeTime(snapshot.importedAt) : "never"}</>
                        )}
                      </span>
                      <span className={styles.snapshotActions}>
                        {refreshing ? (
                          <IconButton
                            action={`Cancel refreshing ${snapshot.name}`}
                            icon={<XIcon />}
                            onClick={() => cancel([snapshot.id])}
                          />
                        ) : (
                          <IconButton
                            action={`Refresh ${snapshot.name}`}
                            icon={<IconRefresh />}
                            disabled={refreshBlocked || refreshingAll}
                            onClick={() => void startRefresh(snapshot)}
                          />
                        )}
                        <Link href={`/tables/${encodeURIComponent(snapshot.name)}`}>
                          Open in Data
                        </Link>
                      </span>
                      {run ? (
                        <SnapshotRefreshNote
                          name={snapshot.name}
                          run={run}
                          className={styles.rowError}
                          onReload={() => {
                            // Whether the other refresh has ended is not known after this either.
                            if (run.outcome?.kind === "busy") dismissRefresh(snapshot.id);
                            void refreshSnapshots();
                          }}
                        />
                      ) : null}
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className={styles.snapshotEmpty}>
                <p>No snapshots yet.</p>
                <button
                  type="button"
                  onClick={() => {
                    skipped.current = false;
                    setAddOpen(true);
                  }}
                >
                  Import tables
                </button>
              </div>
            )}
          </section>
        </div>

        <aside className={styles.sideColumn}>
          <section className={styles.card}>
            <div className={styles.cardHead}>
              <h2>Settings</h2>
              <span>Saving re-tests the connection</span>
            </div>
            <div className={styles.cardBody}>
              <RuledConnectionForm
                mode="edit"
                connection={connection}
                title={false}
                onSaved={(updated) => {
                  setSavedConnection(updated);
                  setNotice(`${updated.name} updated`);
                }}
              />
            </div>
          </section>

          <section className={styles.card}>
            <div className={styles.cardHead}><h2>About</h2></div>
            <div className={styles.cardBody}>
              <dl className={styles.facts}>
                <dt>Created</dt><dd>{formatExactTime(connection.createdAt)}</dd>
                <dt>Last check</dt><dd>{connection.lastCheckedAt ? `${formatExactTime(connection.lastCheckedAt)}${connection.status === "failing" ? ", failed" : ""}` : "Never"}</dd>
                <dt>Server</dt><dd title={connection.serverVersion ?? undefined}>{shortServerVersion(connection.serverVersion)}</dd>
                <dt>PostGIS</dt><dd>{connection.postgisVersion ?? (connection.status === "no_postgis" ? "not installed" : "unknown")}</dd>
                <dt>Encryption</dt><dd>{encryptionLabel(connection)}</dd>
                <dt>Id</dt><dd className={styles.identifier}>{connection.id}</dd>
              </dl>
            </div>
          </section>

          <section className={`${styles.card} ${styles.dangerCard}`}>
            <div className={styles.cardHead}><h2>Delete connection</h2></div>
            <div className={styles.cardBody}>
              <p>
                {snapshots.length
                  ? `${snapshots.length === 1 ? "Its snapshot keeps" : `Its ${snapshots.length} snapshots keep`} the data already imported, but ${snapshots.length === 1 ? "it" : "they"} can no longer refresh.`
                  : "No snapshots depend on it."}
              </p>
              {confirmingDelete ? (
                <span className={styles.deleteConfirm}>
                  <button type="button" data-danger onClick={() => void remove()}>
                    Confirm delete
                  </button>
                  <button type="button" onClick={() => setConfirmingDelete(false)}>
                    Cancel
                  </button>
                </span>
              ) : (
                <button
                  className={styles.deleteButton}
                  type="button"
                  onClick={() => setConfirmingDelete(true)}
                >
                  Delete {connection.name}
                </button>
              )}
            </div>
          </section>
        </aside>
      </div>

      <AddDataDialog
        open={addOpen}
        onClose={closeAddDialog}
        onTableCreated={(table) => {
          settleQueueForClose();
          setAddOpen(false);
          if (!skipped.current) setNotice(`${table.name} is ready.`);
        }}
        onPostgisTableCreated={(table) => {
          // The landed table shows immediately; the server list reconciles
          // behind it (review).
          setSavedSnapshots((current) => [
            ...(current ?? read.snapshots),
            table,
          ]);
          void refreshSnapshots();
        }}
        onSkipped={(s) => {
          skipped.current = s.length > 0;
          setNotice(s.length ? { text: skippedNotice(s), tone: skipTone(s) } : null);
        }}
        uploadQueue={uploadQueue}
        initialPostgisConnectionId={id}
      />
    </div>
  );
}
