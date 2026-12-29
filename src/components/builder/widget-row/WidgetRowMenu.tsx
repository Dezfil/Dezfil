"use client";

import { widgetWords, type MapWidget } from "@/lib/widgets";
import { Menu, MenuItem, MenuLine } from "../../ui/Menu";
import { MoreIcon, PencilIcon, TrashIcon } from "../../ui/icons";
import styles from "../WidgetsTab.module.css";

/** A widget row's menu, with the rows its card on the map has. */
export function WidgetRowMenu({ widget, onOptions, onDelete }: {
  widget: MapWidget;
  onOptions: () => void;
  onDelete: () => void;
}) {
  const words = widgetWords(widget.type);
  return (
    <Menu
      label={`${words.menu} for ${widget.title}`}
      triggerClassName={styles.rowBtn}
      triggerProps={{ "data-hint": "More actions" }}
      trigger={<MoreIcon />}
    >
      <MenuItem onSelect={onOptions} icon={<PencilIcon />}>
        {words.options}
      </MenuItem>
      <MenuLine />
      <MenuItem danger onSelect={onDelete} icon={<TrashIcon />}>
        {words.remove}
      </MenuItem>
    </Menu>
  );
}
