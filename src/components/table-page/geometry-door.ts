/** The buttons that open Set geometry on a table's page. Two stand on a table
 * without geometry, never both: in the line with the guess, or at the top. The
 * chip and the line under the name change a geometry that is there. */
export type GeometryDoor = "strip" | "primary" | "crs" | "change";

export type TablePageTab = "map" | "data";

/** Where a table without geometry offers Set geometry. */
export function geometryDoor({ geometryColumn, canSet, guess, dismissed, panelOpen }: {
  geometryColumn: string | null;
  /** The reader's own table, of a source whose geometry can be set. */
  canSet: boolean;
  /** Dezfil names two columns that look like coordinates. */
  guess: boolean;
  /** "Not now" was pressed on that guess. */
  dismissed: boolean;
  panelOpen: boolean;
}): "strip" | "primary" | null {
  if (geometryColumn !== null || !canSet || panelOpen) return null;
  return guess && !dismissed ? "strip" : "primary";
}

/** The preview a table's page opens on: without geometry there is no map to
 * look at, whoever's table it is. */
export function openingTab(table: { geometryColumn: string | null } | null): TablePageTab {
  return table !== null && table.geometryColumn === null ? "data" : "map";
}
