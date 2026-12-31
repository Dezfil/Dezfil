"use client";

import { useRef, useState, type ReactNode } from "react";
import type { TableListing } from "../../api";
import { counted } from "../../sql/counted";
import { GeometryBadge } from "../../GeometryBadge";
import { Spinner } from "../../Spinner";
import { Button } from "../../ui/Button";
import { TextInput } from "../../ui/Field";
import { ListArea, type ListShown } from "../../ui/ListArea";
import { ErrorNote } from "../../ui/ErrorNote";
import { ScopeFilter } from "../../scope/ScopeFilter";
import { ALL_SCOPE, pickedProject, scopeRows } from "../../scope/model";
import { IconData } from "../../gallery-icons";
import { tablesShown } from "../../list-states";
import { groupTables } from "../drawer/derived-tables";
import { useRecipes } from "../drawer/use-recipes";
import { filterTables } from "./catalog-state";
import type { CatalogListing } from "./use-catalog-tables";
import styles from "./AddLayerCatalog.module.css";

interface Props {
  listing: CatalogListing;
  /** The highlighted row, by name — null for a stateless host (the
   * SQL view's browser highlights nothing; the draft is the state). */
  selected: string | null;
  onPick: (table: TableListing) => void;
  /** To where a file is uploaded, for who has no table yet. The short list
   * beside the SQL editor has no such way, and says in one line that it is
   * empty. */
  onUpload?: () => void;
}

/**
 * The searchable table browser: search over the live listing in its
 * served order (newest first), metadata on every row. Shared by the
 * Tables view and the SQL workbench — one presentation, two selection
 * ownerships. The list states — loading, failed-with-retry,
 * loaded-empty — stay mutually exclusive and each visibly itself (the /
 * pattern).
 *
 * **Grouped (ruling G4): recipe outputs above workspace tables,
 * each derived row carrying the step that wrote it.** This is the
 * surface a user actually turns a table into a layer from, and it is
 * reached without the drawer existing at all — which is why the spec's
 * floor names it explicitly, and the grouping rule stands on that: a grouping
 * that lived only inside the drawer could not satisfy a criterion about
 * inspecting an output *without opening the drawer*.
 *
 * **Scoped (17-A):** one filter row above the search — the project
 * filter — narrows what the browser offers; the grouping, order, search
 * and rows hold unchanged inside the scope; a row is the geometry
 * capsule, the name and the count — the membership tag of left with,
 * the filter above already saying the scope. The filter renders only
 * from a ready world; a pending or failed scoped read keeps its own
 * state and never presents another scope's rows.
 */
export function CatalogTableBrowser({ listing, selected, onPick, onUpload }: Props) {
  const { world, worldError, offered, offeredError, scope, onScope, onRetry } =
    listing;
  const [query, setQuery] = useState("");
  const search = useRef<HTMLInputElement>(null);
  // The recipes are read here rather than threaded through both parents: the
  // grouping is a property of this presentation, and both call sites get it
  // by rendering the browser at all. A failed load leaves every table under
  // Workspace tables rather than taking the list down.
  const { recipes } = useRecipes();

  const empty = world !== null && world.all.length === 0;
  const failure = worldError ?? (empty ? null : offeredError);
  const pending = failure === null && (world === null || (!empty && offered === null));
  const listed = failure === null && !pending && !empty && offered !== null ? offered : null;

  const rows = world === null ? [] : scopeRows(world.all, world.projects, (t) => t.projectIds);
  // The filter renders only when the world CONTAINS the active choice
  // (the plan's rule): a scope whose project was deleted must show its
  // refusal below, never the shared control's All-projects fallback
  // face standing in for it.
  const missingActive =
    scope.kind === "project" && !rows.some((r) => r.id === scope.id);
  const line = listing.homeLine ?? null;
  const filterRow = worldError !== null || world === null || empty || missingActive ? null : (
    <div className={styles.scopeRow}>
      <ScopeFilter rows={rows} scope={scope} onPick={onScope} size="compact" />
      {line && (
        <p className={styles.homeLine} data-home-line>
          In this map’s SQL, {line.asTyped ? <code>{line.whose}</code> : line.whose}’s datasets have plain names. Yours start
          with <code>{line.mine}</code>
        </p>
      )}
    </div>
  );
  const typedOf = listing.typed ?? ((t: TableListing) => t.qualifiedName);

  const left = filterTables(listed ?? [], query);
  const groups = groupTables(left, recipes ?? []).map((group) => (
    <div key={group.key} data-table-group={group.key}>
      <p className={styles.groupEyebrow}>{group.label}</p>
      {group.tables.map(({ table: t }) => {
        // The name as the map's SQL types it, the qualifier quieter.
        const typed = typedOf(t);
        const dot = typed.indexOf(".");
        return (
          <button
            key={t.id}
            className={styles.tableRow}
            aria-label={typed}
            aria-pressed={t.qualifiedName === selected}
            data-selected={t.qualifiedName === selected || undefined}
            data-nonspatial={t.geometryColumn === null || undefined}
            onClick={() => onPick(t)}
          >
            <GeometryBadge table={t} />
            <span className={styles.tableName}>
              {dot >= 0 && <i className={styles.tableQualifier}>{typed.slice(0, dot + 1)}</i>}
              {dot >= 0 ? typed.slice(dot + 1) : typed}
            </span>
            <span className={styles.tableMeta}>
              {counted(t.rowCount, "row")}
            </span>
          </button>
        );
      })}
    </div>
  ));
  const shown: ListShown = listed === null && !empty
    ? { is: "list" }
    : tablesShown(scope, pickedProject(scope, world?.projects)?.name ?? null, world?.all.length ?? 0, listed?.length ?? 0);
  const showAll = () => onScope(ALL_SCOPE);

  // One frame for every state: what an empty list says stands in a place that
  // was there before, and is read out when it comes.
  return (
    <>
      {filterRow}
      {listed && (
        <TextInput
          tier="place"
          ref={search}
          className={styles.search}
          type="search"
          placeholder={`Search ${listed.length} table${listed.length === 1 ? "" : "s"}…`}
          aria-label="Search tables"
          value={query}
          accepted=""
          onChange={(e) => setQuery(e.target.value)}
        />
      )}
      <div
        className={listed ? styles.tableList : styles.stateBody}
        role={listed ? "group" : undefined}
        aria-label={listed ? "Tables" : undefined}
      >
        {failure !== null && <ErrorNote message={failure} onRetry={onRetry} />}
        {pending && (
          <p className={styles.stateHint}>
            <Spinner /> Loading tables…
          </p>
        )}
        {listed && listed.length > 0 && left.length === 0 && (
          <p className={styles.stateHint}>No table name matches “{query}”.</p>
        )}
        {onUpload ? (
          <ListArea shown={shown} icon={<IconData />} title={search} onAdd={onUpload} onAll={showAll} onAgain={onRetry}>
            {groups}
          </ListArea>
        ) : (
          <SmallArea
            shown={shown}
            onAll={() => {
              // The button goes with the line it stands under.
              search.current?.focus();
              showAll();
            }}
          >
            {groups}
          </SmallArea>
        )}
      </div>
    </>
  );
}

/** The list's place where it is short: its rows, or one line and the way to
 * the other tables. The line stands from the start, so it is heard. */
function SmallArea({ shown, onAll, children }: { shown: ListShown; onAll: () => void; children?: ReactNode }) {
  const nothing = shown.is === "list" ? null : shown;
  return (
    <>
      {nothing === null && children}
      <div className={styles.nothingHere} data-on={nothing?.is}>
        <p aria-live="polite">{nothing && (nothing.heading ?? nothing.sentence)}</p>
        {nothing?.button?.does === "all" && <Button onClick={onAll}>{nothing.button.says}</Button>}
      </div>
    </>
  );
}
