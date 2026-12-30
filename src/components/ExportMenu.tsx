"use client";

import { IconDownload } from "./gallery-icons";
import { Menu, MenuItem } from "./ui/Menu";
import { tableExportFormats } from "./builder/export/formats";
import { datasetExportHref, type Addressed } from "./dataset-doors";
import styles from "./ExportMenu.module.css";

/** One export control for every surface: a download trigger
 * opening the menu of its files. The menu behaviour is the kit's — this
 * component was where that contract was written, and it is now a consumer
 * of it like every other menu. */
export function ExportMenu({
  name,
  dataset,
  spatial,
  triggerClassName,
}: {
  /** The name the menu is labelled with. */
  name: string;
  /** The dataset exported, addressed by the name its reader types. */
  dataset: Addressed;
  /** Whether the table has geometry — GeoJSON is only offered when it does. */
  spatial: boolean;
  triggerClassName?: string;
}) {
  return (
    <Menu
      className={styles.wrap}
      label={`Export ${name}`}
      triggerClassName={triggerClassName}
      triggerProps={{ "data-hint": "Export this table" }}
      trigger={<IconDownload />}
      menuClassName={styles.menu}
    >
      {tableExportFormats(spatial).map(({ format, label, hint }) => (
        <MenuItem key={format} href={datasetExportHref(dataset, format)} description={hint}>
          {label}
        </MenuItem>
      ))}
    </Menu>
  );
}
