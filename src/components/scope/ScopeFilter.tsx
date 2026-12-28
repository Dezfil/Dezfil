"use client";

import { Fragment } from "react";
import { IconCaret, IconFolder } from "../gallery-icons";
import { Menu, MenuHeading, MenuItem, MenuLine } from "../ui/Menu";
import { CheckIcon } from "../ui/icons";
import {
  activeRow,
  printedCount,
  type ProjectScope,
  type ScopeRow,
} from "./model";
import styles from "./ScopeFilter.module.css";

/**
 * The project filter: first in the toolbar, the active scope and its
 * count on its face, the popover listing All projects, every project
 * and Not in a project with the active row checked. The rows' counts
 * arrive derived; this control only presents and picks. The count's place
 * on the face stands before the number does, so nothing beside the filter
 * moves when it lands. What a row
 * prints is the model's printedCount — All projects prints none, on the
 * face and in the menu alike, and every other row keeps its number.
 * Both count elements carry `data-scope-count` so a check can read the
 * count itself: a row's text is its project's name followed by its
 * number, and a bare `toContainText("2")` against it matches any name
 * holding a 2 — which is how a count assertion passes with the count
 * gone.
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
      triggerLabel={scoped ? `Filter by project: ${active.name}` : undefined}
      className={styles.wrap}
      align="start"
      triggerClassName={triggerClass}
      menuClassName={styles.menu}
      trigger={
        <span className={styles.face} data-on={scoped || undefined}>
          <IconFolder />
          <span className={styles.faceName}>{active.name}</span>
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
      <ScopeMenuRows rows={rows} scope={scope} onPick={onPick} />
    </Menu>
  );
}

/** The popover's rows: All projects, the reader's own projects, then the
 * projects shared with them under a line and its heading, each with its
 * owner's first name, and Not in a project last, after a line. */
export function ScopeMenuRows({
  rows,
  scope,
  onPick,
}: {
  rows: ScopeRow[];
  scope: ProjectScope;
  onPick: (id: string) => void;
}) {
  const active = activeRow(rows, scope);
  const firstShared = rows.find((row) => row.shared)?.id ?? null;
  return (
    <>
      {rows.map((row) => {
        const count = printedCount(row);
        const isActive = row.id === active.id;
        return (
          <Fragment key={row.id}>
            {row.id === firstShared && (
              <>
                <MenuLine />
                <MenuHeading>Shared with you</MenuHeading>
              </>
            )}
            {row.id === "none" && <MenuLine />}
            <MenuItem
              className={isActive ? styles.activeRow : undefined}
              current={isActive}
              onSelect={() => onPick(row.id)}
              end={
                <>
                  {row.owner && <span className={styles.rowOwner}>{row.owner}</span>}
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
              <span className={styles.rowName}>{row.name}</span>
            </MenuItem>
          </Fragment>
        );
      })}
    </>
  );
}
