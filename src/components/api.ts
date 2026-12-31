import type { DataTable } from "@/lib/metadata/tables";
import type { TableInspection, TableListing } from "@/lib/table-service";
import type { RecipeOrigin } from "@/lib/metadata/recipes";
import type { WorkflowListing } from "./workflow-model";
import type { MapOverview } from "@/lib/map-service";
import type { OperationDef } from "@/lib/operations/catalog";
import { screenWords, unexplainedAnswer } from "./failure-copy";
import { readJson, readList } from "./read-failure";

export type { DataTable, TableInspection, TableListing, MapOverview };

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    /** A sql_error's place in the submitted SQL, 1-based. */
    position?: { line: number; column: number };
    /** The query itself is wrong: it cannot be read, or it names what is not
     * there. Without it the same query may work another time. */
    queryAtFault?: true;
    /** The columns whose names are nearest to one that is not there. */
    closestNames?: string[];
    /** The answer was not the app's own, such as a proxy's page, so nothing
     * is known of what the server did. Set here, never by the server. */
    unread?: true;
  };
}

/** Extract the documented error shape from a failed API response. */
export async function readApiError(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as ApiErrorBody;
    return screenWords(body.error.message, body.error.closestNames);
  } catch {
    return unexplainedAnswer(response.status);
  }
}

/** Like readApiError, but keeps the machine-readable code —
 * truth surfaces key their prose on it. An unparseable body falls back to
 * the documented `internal` code, never to raw text. */
export async function readApiFailure(
  response: Response,
): Promise<ApiErrorBody["error"]> {
  try {
    const body = (await response.json()) as ApiErrorBody;
    if (body?.error?.code && body?.error?.message) return { ...body.error, message: screenWords(body.error.message, body.error.closestNames) };
  } catch {
    // fall through to the generic shape
  }
  return { code: "internal", message: unexplainedAnswer(response.status), unread: true };
}

export function formatCount(n: number): string {
  return new Intl.NumberFormat("en-US").format(n);
}

/** Human size for a byte count; em dash when unknown. */
export function formatBytes(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "—";
  if (n < 1024) return `${n} B`;
  const kb = n / 1024;
  if (kb < 1024) return `${Math.round(kb)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return mb < 10 ? `${mb.toFixed(1)} MB` : `${Math.round(mb)} MB`;
  const gb = mb / 1024;
  return gb < 10 ? `${gb.toFixed(1)} GB` : `${Math.round(gb)} GB`;
}

/** Compact count for card overlays: 48.2k, 1.2M. */
export function formatCompactCount(n: number): string {
  if (n < 10_000) return new Intl.NumberFormat("en-US").format(n);
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 100_000 ? 1 : 0)}k`;
  return `${(n / 1_000_000).toFixed(n < 10_000_000 ? 1 : 0)}M`;
}

/**
 * The browser-safe reads the workflow canvas shares with the console's
 * table listing and the builder's operation catalog: one request each,
 * throwing the documented error text, so a page can compose them into one
 * exclusive state.
 */
export function readTables(): Promise<TableListing[]> {
  return readJson("read your tables", "/api/tables", { cache: "no-store" });
}

/** The recipes listing, by origin when asked: the
 * Workflows list reads the workflows, the Data page reads them to fold
 * their outputs into folders. */
export function readRecipes(origin?: RecipeOrigin): Promise<WorkflowListing[]> {
  const address = origin ? `/api/recipes?origin=${origin}` : "/api/recipes";
  return readList("load the workflows", address, "recipes", { cache: "no-store" });
}

export async function readOperations(): Promise<OperationDef[]> {
  return (await readJson<{ operations: OperationDef[] }>("read the operations", "/api/operations")).operations;
}
