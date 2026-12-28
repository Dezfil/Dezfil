"use client";

import { Menu, MenuItem } from "../ui/Menu";
import {
  SNIPPETS,
  describeSnippet,
  renderSnippet,
  type SnippetContext,
} from "./sql-snippets";
import styles from "./SqlConsole.module.css";

/** The Snippets menu: five editable starting
 * points, seeded with the selected table; the host applies the ownership
 * rule; nothing runs on insertion. It opens above its button, which stands
 * at the foot of the editor. */
export function SnippetsMenu({
  context,
  onPick,
}: {
  context: SnippetContext;
  onPick: (sql: string) => void;
}) {
  return (
    <Menu
      label="Snippets"
      className={styles.menuHost}
      side="above"
      align="start"
      triggerClassName={styles.ghostBtn}
      triggerProps={{ title: "Insert a starting point for a spatial query" }}
      trigger="Snippets"
      menuClassName={styles.snippets}
    >
      {SNIPPETS.map((s) => (
        <MenuItem
          key={s.id}
          description={describeSnippet(s, context)}
          onSelect={() => onPick(renderSnippet(s, context))}
        >
          {s.name}
        </MenuItem>
      ))}
    </Menu>
  );
}
