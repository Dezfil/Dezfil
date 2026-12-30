"use client";

import { Button } from "../ui/Button";
import { Menu, MenuItem } from "../ui/Menu";
import { ChevronIcon } from "../ui/icons";
import { OPERATION_GLYPHS } from "../ui/operation-icons";
import {
  SNIPPETS,
  describeSnippet,
  renderSnippet,
  type SnippetContext,
} from "./sql-snippets";
import styles from "./SqlConsole.module.css";

/** The Snippets menu: five editable starting
 * points, seeded with the selected table, each with the icon of the tool that
 * does the same; the host applies the ownership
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
      triggerAs={Button}
      triggerProps={{ title: "Insert a starting point for a spatial query" }}
      trigger={<>Snippets <ChevronIcon /></>}
      menuClassName={styles.snippets}
    >
      {SNIPPETS.map((s) => (
        <MenuItem
          key={s.id}
          icon={OPERATION_GLYPHS[s.symbol]()}
          description={describeSnippet(s, context)}
          onSelect={() => onPick(renderSnippet(s, context))}
        >
          {s.name}
        </MenuItem>
      ))}
    </Menu>
  );
}
