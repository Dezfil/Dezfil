import type { DuckDBConnection } from "@duckdb/node-api";
import { mayChooseGeometry } from "@/lib/geometry/eligibility";
import type { DatasetScope } from "@/lib/query/access";
import { recordedInputs } from "@/lib/query/evaluation-inputs";
import { mountPlanOf } from "@/lib/query/mount-plan";
import { lostGeometryCopy } from "./layer-copy";

/** Why a layer has no shapes any more, told to who looks at it. The way to
 * give a table its shapes back is named where the query reads a table without
 * any and this person can do that with it. */
export function lostGeometry(conn: DuckDBConnection, scope: DatasetScope): string {
  const { datasets, catalogue } = recordedInputs(conn), read = new Set(datasets.map(({ id }) => id));
  const tables = catalogue ? [] : mountPlanOf(conn)?.namespace.datasets.filter(({ id }) => read.has(id)) ?? [];
  return lostGeometryCopy(tables.some((table) => !table.geometryColumn && mayChooseGeometry(scope, table)));
}
