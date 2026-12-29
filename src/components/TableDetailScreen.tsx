"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { TableInspection } from "./api";
import { usePathname } from "next/navigation";
import { contributePath, releasePath } from "@/components/shell/path-model";
import { PlainCrumbTail } from "@/components/shell/PlainCrumbTail";
import {
  formatBytes,
  formatCount,
} from "./api";
import { AddToMapDialog, tableSubject } from "./AddToMapDialog";
import { DeleteTableDialog, type DeletableTable } from "./DeleteTableDialog";
import { BackLink } from "./BackLink";
import { ExportMenu } from "./ExportMenu";
import { datasetQueryHref } from "./dataset-doors";
import { datasetSqlName } from "./dataset-sql-name";
import { TablePreviewMap } from "./TablePreviewMap";
import { Spinner } from "./Spinner";
import { TablePreviewGrid } from "./TablePreviewGrid";
import { ChoicePreviewMap } from "./set-geometry/ChoicePreviewMap";
import { livePreview } from "./set-geometry/live-preview";
import { SetGeometryPanel } from "./set-geometry/SetGeometryPanel";
import { canSetGeometry } from "./set-geometry/eligibility";
import { ProposalStrip, proposedPair } from "./set-geometry/ProposalStrip";
import { useSetGeometryPanel } from "./set-geometry/use-set-geometry-panel";
import { geometryDoor, openingTab, type GeometryDoor, type TablePageTab } from "./table-page/geometry-door";
import { firstName } from "@/lib/first-name";
import { NamedSentence } from "./table-page/NamedSentence";
import { RefreshNote, RefreshStatus } from "./table-page/RefreshReport";
import { usePanelFocus } from "./table-page/use-panel-focus";
import { useTableRead } from "./table-page/use-table-read";
import { useTableRefresh } from "./table-page/use-table-refresh";
import type { GeometrySetResult } from "./set-geometry/types";
import {
  IconAddToMap,
  IconMap,
  IconRefresh,
  IconSql,
  IconTable,
  IconTrash,
} from "./gallery-icons";
import {
  CrsChip,
  GeometryChip,
  HeaderChip,
  SourceChip,
  sourceTitle,
  isRefreshableImport,
} from "./table-chips";
import { GeometryProvenance } from "./GeometryProvenance";
import { TableRunState } from "./TableRunState";
import { useRecipes } from "./builder/drawer/use-recipes";
import gallery from "./gallery.module.css";
import { TabPanel, Tabs } from "./ui/Tabs";
import { AsyncState } from "./ui/AsyncState";
import { CaretIcon, ChevronIcon, GeoPinIcon } from "./ui/icons";
import { ErrorNote } from "./ui/ErrorNote";
import { PostgisProvenance } from "./connections/PostgisProvenance";
import { formatExactTime, formatRelativeTime } from "./when";
import styles from "./TableDetailScreen.module.css";

/** The dataset detail: header with chips and actions, then two
 * tabs — the table's features on a map, and its first rows. */

/** The detail's path contribution. */
function usePathContribution(table: TableInspection | null): void {
  const pathname = usePathname();
  const name = table?.name ?? null;
  const projectId =
    table && table.projectIds.length === 1 ? table.projectIds[0] : null;
  useEffect(() => {
    if (!name) return;
    contributePath(pathname, { name, projectId });
    return () => releasePath(pathname);
  }, [pathname, name, projectId]);
}

export function TableDetailScreen({
  name,
  openGeometry = false,
}: {
  name: string;
  /** The open-with-panel address: open the panel on mount. */
  openGeometry?: boolean;
}) {
  const router = useRouter();
  // The table the delete dialog was opened for, kept as it was when the
  // trash button was pressed: a reread can hand this page a same-named
  // replacement while the dialog is open, and the dialog must not follow it.
  const [deleting, setDeleting] = useState<DeletableTable | null>(null);
  const [addToMap, setAddToMap] = useState<string | null>(null);
  // Until the reader picks a preview, the table decides which one stands.
  const [chosenTab, setTab] = useState<TablePageTab | null>(null);
  // **Where a derived dataset came from, on the surface a user inspects its
  // features from**. Without it this screen shows an operation's output as an
  // anonymous table: the name of the step that wrote it lives only in the
  // recipe, which is the drawer, which is exactly the surface the guardrail
  // says results must not depend on.
  const { recipes, error: recipesError, reload: reloadRecipes } = useRecipes();
  const { state: tableState, table: read, rereadError, rereading, retry: retryTable, reread, take } = useTableRead(name);
  const refresh = useTableRefresh(read, reread);
  // The set-geometry panel: one controller per dataset; a successful
  // apply re-reads the dataset the way a refresh does, so the chip, the
  // record line, the primary action and both previews come from the one
  // read the page always uses. The shapes are new, so the map comes to the
  // front, once.
  const applied = useCallback((result: GeometrySetResult) => {
    setTab("map");
    take(result.table);
    reread();
  }, [reread, take]);
  // The panel's controller lives here, above the loading boundary, so the
  // address opens the panel once, not once per mount. The facts a door opens
  // on are the current read's.
  const showGeometryData = useCallback(() => setTab("data"), []);
  // The proof of a projection is where it puts the rows.
  const showGeometryMap = useCallback(() => setTab("map"), []);
  const panel = useSetGeometryPanel({
    name,
    table: { geometryColumn: read?.geometryColumn ?? null, crsAssumed: read?.crsAssumed ?? false },
    onApplied: applied,
    onOpen: showGeometryData,
    onPlaced: showGeometryMap,
  });

  // Pending, failed-with-retry and content are distinct, and the empty
  // shell is never shown as if the read had finished. A table that is read
  // again stays on the screen meanwhile.
  usePathContribution(read);
  if (read === null) {
    return (
      <div>
        <Link href="/data" className={styles.backLink}>
          <ChevronIcon /> Data
        </Link>
        <AsyncState
          state={tableState}
          onRetry={retryTable}
          pendingLabel="Reading table…"
        >
          {() => null}
        </AsyncState>
      </div>
    );
  }

  const table = read;
  // The shell's path model: the table detail contributes its name —
  // plain, not editable — and its project only when membership is
  // unambiguous (several projects contribute none).
  return (
    <TableDetail
      table={table}
      tab={chosenTab ?? openingTab(table)}
      setTab={setTab}
      rereadError={rereadError}
      rereading={rereading}
      reread={reread}
      deleting={deleting}
      setDeleting={setDeleting}
      refresh={refresh}
      addToMap={addToMap}
      setAddToMap={setAddToMap}
      recipes={recipesError ? null : recipes}
      onRunSettled={() => {
        reloadRecipes();
        reread();
      }}
      panel={panel}
      router={router}
      openGeometry={openGeometry}
    />
  );
}

/** A note leaves the page with what is pressed in it, so the focus goes to
 * the button that refreshes, where the next step is. */
function andStayAtRefresh(act: () => void): void {
  act();
  document.querySelector<HTMLElement>("[data-refresh-table]")?.focus();
}

/** The read dataset's screen, split from the read; the panel it docks is
 * the screen's, handed in so it outlives the read. */
function TableDetail({
  table,
  tab,
  setTab,
  rereadError,
  rereading,
  reread,
  deleting,
  setDeleting,
  refresh,
  addToMap,
  setAddToMap,
  recipes,
  onRunSettled,
  panel,
  router,
  openGeometry,
}: {
  table: TableInspection;
  tab: TablePageTab;
  setTab: (tab: TablePageTab) => void;
  rereadError: string | null;
  rereading: boolean;
  reread: () => void;
  deleting: DeletableTable | null;
  setDeleting: (table: DeletableTable | null) => void;
  refresh: ReturnType<typeof useTableRefresh>;
  addToMap: string | null;
  setAddToMap: (name: string | null) => void;
  recipes: ReturnType<typeof useRecipes>["recipes"] | null;
  onRunSettled: () => void;
  panel: ReturnType<typeof useSetGeometryPanel>;
  router: ReturnType<typeof useRouter>;
  openGeometry: boolean;
}) {
  const panelOpen = panel.state.phase === "open";
  // The inspection in flight (field round): a large dataset's
  // read takes seconds, and the page must show the work from the first
  // click, whichever door opened it, rather than nothing until it lands.
  const opening = panel.state.phase === "opening";
  const answer = panelOpen ? panel.state.preview.answer : null;
  // Only where the API accepts the dataset's source, and to its owner.
  const canSet = canSetGeometry(table);
  // The proposal strip over the page's own read: the first weak
  // pair candidate; Not now removes it for this visit.
  const proposal =
    canSet && table.geometryColumn === null
      ? proposedPair(table.geometryCandidates)
      : null;
  const [proposalDismissed, setProposalDismissed] = useState(false);
  const door = geometryDoor({
    geometryColumn: table.geometryColumn,
    canSet,
    guess: proposal !== null,
    dismissed: proposalDismissed,
    panelOpen,
  });
  // The button that was pressed is the one that turns until the panel is there.
  const [pressed, setPressed] = useState<GeometryDoor | null>(null);
  const openFrom = (from: GeometryDoor, ...options: Parameters<typeof panel.open>) => {
    setPressed(from);
    panel.open(...options);
  };
  const busyDoor = opening ? pressed : null;
  usePanelFocus(panel.state, pressed);
  // The address opens the panel once per dataset, however often the
  // detail mounts; a dataset the API refuses shows the page as shipped
  // with the refusal in its note.
  const { openByAddress } = panel;
  useEffect(() => {
    if (openGeometry) openByAddress();
  }, [openGeometry, openByAddress]);
  // The inspection the panel could not open on (a dataset the API refuses,
  // reached by a door or by address): the page's own note, as the API
  // words it, with the page as shipped behind it.
  const pageError = panel.state.openError;
  // While the panel is open the grid shows the answer's own rows with its
  // chosen columns tagged and its unreadable rows marked (live-preview.ts).
  const grid = livePreview(panel.state, table);
  // A dataset is changed by its owner alone, whatever the reader's role on
  // a project that files it. One's own is typed by its plain name, someone
  // else's by `<sql name>.<name>`.
  const own = table.qualifiedName === table.name;

  return (
    <div className={styles.screen}>
      <PlainCrumbTail name={table.name} owner={table.owner} />
      <div className={styles.head}>
        <BackLink href="/data" label="Back to Data" />
        <div className={styles.title}>
          <h1>{table.name}</h1>
          <div className={gallery.cardChips}>
            <SourceChip table={table} />
            <GeometryChip table={table} />
            <CrsChip
              table={table}
              onOpen={
                canSet
                  ? () => openFrom("crs", null, { markProjection: true })
                  : undefined
              }
              busy={busyDoor === "crs"}
            />
            <HeaderChip table={table} />
            <span className={gallery.chip}>
              updated {formatRelativeTime(table.importedAt ?? table.createdAt)}
            </span>
          </div>
          {/* The name the SQL page opens this dataset by, one's own too. */}
          <p className={styles.inSql} data-sql-name="">
            In SQL: <code>{datasetSqlName(table)}</code>
          </p>
        </div>
        <div className={styles.side}>
          <div className={styles.actions}>
            {table.geometryColumn ? (
              // The list pages' add button, as the door below: one slot, one
              // treatment whichever state the dataset is in.
              <button
                type="button"
                className={gallery.primary}
                onClick={() => setAddToMap(table.qualifiedName)}
                data-add-to-map="primary"
              >
                <IconAddToMap />
                Add to a map
              </button>
            ) : (
              door === "primary" && (
                // The list pages' add button (ListHeading), so the slot reads
                // as one family with Add data and New map. While the
                // inspection is read the door is busy the way the kit's
                // Button is: it cannot fire again, says so, and spins.
                <button
                  type="button"
                  className={gallery.primary}
                  onClick={() => openFrom("primary")}
                  disabled={opening}
                  aria-busy={busyDoor === "primary" || undefined}
                  data-set-geometry-door="primary"
                >
                  <GeoPinIcon />
                  {busyDoor === "primary" && <Spinner size={12} tone="current" />}
                  Set geometry
                </button>
              )
            )}
            <button
              className={styles.aux}
              title="Query in SQL"
              aria-label={`Query ${table.name} in SQL`}
              onClick={() => router.push(datasetQueryHref(table))}
            >
              <IconSql />
            </button>
            <ExportMenu
              name={table.name}
              dataset={table}
              spatial={!!table.geometryColumn}
              triggerClassName={styles.aux}
            />
            {own && isRefreshableImport(table) && (
              <button
                className={styles.aux}
                title="Re-run the stored import"
                aria-label="Re-run the stored import"
                data-busy={refresh.running || undefined}
                // Off while it runs, and still where the focus can stand.
                aria-disabled={refresh.running || undefined}
                onClick={() => {
                  if (!refresh.running) refresh.start();
                }}
                data-refresh-table=""
              >
                <IconRefresh />
              </button>
            )}
            {own && (
              <button
                className={`${styles.aux} ${styles.auxDanger}`}
                title="Delete this table and its data"
                aria-label={`Delete ${table.name}`}
                onClick={() => setDeleting({ id: table.id, name: table.name, rowCount: table.rowCount })}
              >
                <IconTrash />
              </button>
            )}
            {own && deleting && (
              <DeleteTableDialog
                table={deleting}
                onClose={() => setDeleting(null)}
                onDeleted={() => router.push("/data")}
              />
            )}
          </div>
          {/* Whatever their role on a project it is filed in. */}
          {!own && (
            <p className={styles.ownerOnly} data-owner-only="">
              <NamedSentence sentence="Only {name} can change or delete it." name={firstName(table.owner.name)} whole={table.owner.name} />
            </p>
          )}
        </div>
      </div>

      {proposal && door === "strip" && (
        <ProposalStrip
          pair={proposal}
          disabled={opening}
          busy={busyDoor === "strip"}
          onSetGeometry={(seed) => openFrom("strip", seed)}
          onNotNow={() => setProposalDismissed(true)}
        />
      )}

      {pageError && (
        <ErrorNote
          message={pageError}
          onDismiss={() => panel.controller.dismiss()}
        />
      )}
      {rereadError && <ErrorNote message={rereadError} onRetry={reread} />}

      <RefreshStatus name={table.name} run={refresh.run} />
      {refresh.note && (
        <RefreshNote
          name={table.name}
          run={refresh.note}
          rereading={rereading}
          onAgain={() => andStayAtRefresh(() => refresh.start(refresh.note?.release))}
          onReload={() => andStayAtRefresh(refresh.reload)}
          onDismiss={() => andStayAtRefresh(refresh.dismiss)}
          onOpen={(path) => router.push(path)}
        />
      )}

      {!refresh.running && <p className={styles.provenance}>
        {table.source === "postgis" ? (
          <PostgisProvenance table={table} />
        ) : (
          sourceTitle(table)
        )}
        <GeometryProvenance
          record={table.geometryRecord}
          onChange={canSet ? () => openFrom("change") : undefined}
          busy={busyDoor === "change"}
        />
        <TableRunState
          // A failed read answers `[]` with an error beside it; ownership
          // is then unknown, never "nothing owns it".
          recipes={recipes}
          table={table}
          onSettled={onRunSettled}
        />
        {own && table.source === "overture" && (
          <button
            className={styles.provenanceAct}
            onClick={() => refresh.start("latest")}
            title="Move the stored recipe to the newest Overture release and re-import"
          >
            Update to latest release
          </button>
        )}
        {table.importedAt && (
          <> · last run {formatExactTime(table.importedAt)}</>
        )}
      </p>}

      <div className={styles.bodyRow}>
        {(panelOpen || opening) && (
          <SetGeometryPanel
            name={table.name}
            state={panel.state}
            controller={panel.controller}
          />
        )}
        <div className={styles.paneCol}>
          <div className={styles.tabsRow}>
            <Tabs
              group="table-detail"
              label="Table views"
              className={styles.tabs}
              value={tab}
              onChange={setTab}
              tabs={[
                {
                  value: "map" as const,
                  name: "Map preview",
                  label: (
                    <>
                      <IconMap />
                      Map preview
                    </>
                  ),
                },
                {
                  value: "data" as const,
                  name: "Data preview",
                  label: (
                    <>
                      <IconTable />
                      Data preview
                    </>
                  ),
                },
              ]}
            />
            {panelOpen && (
              <span className={styles.liveTag} data-live-tag="">
                <i />
                Preview of the choice
              </span>
            )}
          </div>

          {tab === "map" && (
            <TabPanel group="table-detail" value="map" className={styles.pane}>
              {answer ? (
                <ChoicePreviewMap
                  answer={answer}
                  record={panel.state.preview.answerRecord}
                />
              ) : (
                <TablePreviewMap
                  name={table.qualifiedName}
                  crsAssumed={table.crsAssumed}
                  hasGeometry={table.geometryColumn !== null}
                  file={table.file}
                />
              )}
            </TabPanel>
          )}

          {tab === "data" && (
            <TabPanel group="table-detail" value="data" className={styles.pane}>
              <TablePreviewGrid
                columns={grid.columns}
                rows={grid.rows}
                tags={grid.tags}
                marks={grid.marks}
              />
              <p className={styles.previewNote}>
                Showing the first {formatCount(grid.rows.length)} of{" "}
                {formatCount(table.rowCount)} rows ·{" "}
                {grid.columns.length} columns · {formatBytes(table.sizeBytes)} on
                disk ·{" "}
                <Link
                  href={datasetQueryHref(table)}
                  className={styles.sqlLink}
                >
                  Open in SQL workspace <CaretIcon />
                </Link>
              </p>
            </TabPanel>
          )}
        </div>
      </div>

      <AddToMapDialog
        key={addToMap ?? "closed"}
        subject={tableSubject(addToMap)}
        onClose={() => setAddToMap(null)}
      />
    </div>
  );
}
