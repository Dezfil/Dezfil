"use client";

import { Fragment, useMemo } from "react";
import { IconCaret, IconFolder } from "../gallery-icons";
import { isNumbered, nameWithMark, useToldApart } from "../projects/told-apart";
import { Menu, MenuHeading, MenuItem, MenuLine } from "../ui/Menu";
import { CheckIcon } from "../ui/icons";
import {
  ALL_SCOPE,
  activeRow,
  menuRows,
  printedCount,
  type ProjectScope,
  type ScopeRow,
} from "./model";
import { NO_PROJECT, UNREACHED_PROJECT } from "@/lib/project-filter";
import styles from "./ScopeFilter.module.css";

/**
 * The project filter: first in the toolbar, the active scope and its
 * count on its face, the popover listing All projects, every project,
 * Not in a project and, while anything is in one, a project the reader is not
 * in, with the active row checked. The rows' counts
 * arrive derived; this control only presents and picks. The count's place
 * on the face stands before the number does, so nothing beside the filter
 * moves when it lands. What a row
 * prints is the model's printedCount — All projects prints none, on the
 * face and in the menu alike, and every other row keeps its number.
 * Both count elements carry `data-scope-count` so a check can read the
 * count itself: a row's text is its project's name followed by its
 * number, and a bare `toContainText("2")` against it matches any name
 * holding a 2 — which is how a count assertion passes with the count
 * gone. Projects of one name are told apart as everywhere: by who is in
 * them, or by a number.
 */
export function ScopeFilter({
  rows,
  scope,
  onPick,
  size = "chrome",
}: {
  rows: ScopeRow[];
  scope: ProjectScope;
  onPick: (id: string) => void;
  /** The toolbar's chrome height (page 12 A), or the add-layer
   * catalog's own control height (page 17 A). */
  size?: "chrome" | "compact";
}) {
  const active = activeRow(rows, scope);
  const apart = useToldApart(useMemo(() => rows.filter(({ id }) => !NO_ONES.has(id)).map(asProject), [rows]));
  const mark = apart.get(active.id ?? "");
  const faceCount = printedCount(active);
  const scoped = scope.kind !== "all";
  const triggerClass = [
    styles.trigger,
    scoped ? styles.triggerOn : null,
    size === "compact" ? styles.triggerCompact : null,
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <Menu
      label="Filter by project"
      triggerLabel={scoped ? `Filter by project: ${nameWithMark(active.name, mark)}` : undefined}
      className={styles.wrap}
      align="start"
      triggerClassName={triggerClass}
      menuClassName={styles.menu}
      trigger={
        <span className={styles.face} data-on={scoped || undefined}>
          <IconFolder />
          <span className={styles.faceName}>{active.name}</span>
          {mark && <span className={styles.faceMark}>({mark})</span>}
          {scoped && (
            <span className={styles.faceCount} data-scope-count={faceCount !== null || undefined}>
              {faceCount !== null && <>· {faceCount}</>}
            </span>
          )}
          <span className={styles.caret}>
            <IconCaret />
          </span>
        </span>
      }
    >
      <ScopeMenuRows rows={rows} scope={scope} apart={apart} onPick={onPick} />
    </Menu>
  );
}

/** The rows that are no project. */
const NONE: ReadonlyMap<string, string> = new Map();
const NO_ONES = new Set<string>([ALL_SCOPE, NO_PROJECT, UNREACHED_PROJECT]);
const asProject = ({ id, name, shared, owner }: ScopeRow) =>
  ({ id, name, role: shared ? "editor" : "owner", ...(owner && { owner: { name: owner, sqlName: owner } }) }) as const;

/** What stands beside a row's name: the owner of a shared project, and what
 * tells it from another of that name, unless that is the owner once more. */
function besideName({ id, shared, owner }: ScopeRow, apart: ReadonlyMap<string, string>): string {
  const mark = apart.get(id);
  return [owner && `by ${owner}`, mark && (!shared || isNumbered(mark)) && mark].filter(Boolean).join(" · ");
}

/** The popover's rows: All projects, the reader's own projects, then the
 * projects shared with them under a line and its heading, each with its
 * owner beside it, and after a line what is in no project and what is in one
 * the reader is not in. A number stands alone at the end of its row. */
export function ScopeMenuRows({
  rows,
  scope,
  apart = NONE,
  onPick,
}: {
  rows: ScopeRow[];
  scope: ProjectScope;
  /** What tells the projects apart whose name is not theirs alone. */
  apart?: ReadonlyMap<string, string>;
  onPick: (id: string) => void;
}) {
  const active = activeRow(rows, scope);
  const firstShared = rows.find((row) => row.shared)?.id ?? null;
  return (
    <>
      {menuRows(rows).map((row) => {
        const count = printedCount(row);
        const isActive = row.id === active.id;
        const beside = besideName(row, apart);
        return (
          <Fragment key={row.id}>
            {row.id === firstShared && (
              <>
                <MenuLine />
                <MenuHeading>Shared with you</MenuHeading>
              </>
            )}
            {row.id === NO_PROJECT && <MenuLine />}
            <MenuItem
              className={isActive ? styles.activeRow : undefined}
              current={isActive}
              onSelect={() => onPick(row.id)}
              end={
                <>
                  {count !== null && (
                    <span className={styles.rowCount} data-scope-count>
                      {count}
                    </span>
                  )}
                  <span className={styles.rowCheck}>
                    {isActive ? <CheckIcon /> : null}
                  </span>
                </>
              }
            >
              <span className={styles.rowWords}>
                <span className={styles.rowName}>{row.name}</span>
                {beside && (
                  <>
                    {" "}
                    <span className={styles.rowOwner}>{beside}</span>
                  </>
                )}
              </span>
            </MenuItem>
          </Fragment>
        );
      })}
    </>
  );
}
