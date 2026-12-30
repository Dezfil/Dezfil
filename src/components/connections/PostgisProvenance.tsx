"use client";

import Link from "next/link";
import type { DataTable } from "@/components/api";
import type { PgConnection } from "@/lib/metadata/connections";
import { useAsync, type Async } from "@/components/ui/AsyncState";
import { copiedFrom } from "@/components/table-page/table-origin";
import { fetchConnections } from "./connection-view";

export function PostgisProvenanceView({
  table,
  state,
}: {
  table: DataTable;
  state: Async<PgConnection[]>;
}) {
  const copied = copiedFrom(table);
  if (copied === null) return <>Copied from a PostGIS database</>;
  if (state.status !== "ready") return <>Copied from {copied.relation}</>;
  const live = state.value.find(
    (connection) => connection.id === copied.connectionId,
  );
  return (
    <>
      Copied from {copied.relation} in {live ? (
        <Link href={`/connections/${live.id}`}>&quot;{live.name}&quot;</Link>
      ) : (
        <>&quot;{copied.connectionName}&quot;</>
      )}
    </>
  );
}

/** For the reader's own copy alone. A live connection owns its current name
 * and URL. Once it is deleted, the stored name remains as text. */
export function PostgisProvenance({ table }: { table: DataTable }) {
  const connectionId = String(table.sourceParams?.connectionId ?? "");
  const { state } = useAsync(fetchConnections, `provenance:${connectionId}`);
  return <PostgisProvenanceView table={table} state={state} />;
}
