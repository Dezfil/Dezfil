import type { DuckDBConnection } from "@duckdb/node-api";
export const REJECTED: string;
export const CHECKED_CRS: string;
export const CHECKED_TRANSFORM: string;
export function registerCrsValidator(conn: DuckDBConnection): void;
