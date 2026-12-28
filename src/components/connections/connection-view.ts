import type { PgConnection, PgConnectionStatus } from "@/lib/metadata/connections";
import type { DataTable } from "@/lib/metadata/tables";
import { formatRelativeTime } from "@/components/api";
import { asRequest, readList } from "@/components/read-failure";

export interface ConnectionLedgerEntry {
  connection: PgConnection;
  snapshots: DataTable[];
}

export const STATUS_LABELS: Record<PgConnectionStatus, string> = {
  connected: "Connected",
  failing: "Failing",
  no_postgis: "No PostGIS",
  not_checked_lately: "Not checked lately",
  never_checked: "Never checked",
};

export function lastCheckLabel(connection: PgConnection): string {
  if (!connection.lastCheckedAt) return "never";
  const when = formatRelativeTime(connection.lastCheckedAt);
  return connection.status === "failing" ? `failed ${when}` : when;
}

/** How a connection is encrypted, as the ledger and its page say it. */
export function encryptionLabel(connection: Pick<PgConnection, "ssl" | "sslVerify">): string {
  if (!connection.ssl) return "SSL not required";
  return connection.sslVerify ? "SSL, certificate checked" : "SSL required";
}

export function serverAddress(connection: PgConnection): string {
  return `${connection.host}:${connection.port}/${connection.database}`;
}

/** The product and version alone ("PostgreSQL 18.6"): the stored value
 * carries the source's whole version sentence, which fits no card. */
export function shortServerVersion(serverVersion: string | null): string {
  if (!serverVersion) return "unknown";
  return serverVersion.split(" on ")[0].replace(/\s*\([^)]*\)/g, "").trim();
}

export function fetchConnections(): Promise<PgConnection[]> {
  return readList("load the connections", "/api/connections/postgis");
}

export function fetchSnapshots(connectionId: string): Promise<DataTable[]> {
  const address = `/api/connections/postgis/${connectionId}/snapshots`;
  return readList("load the connection's snapshots", address, "snapshots");
}

export async function fetchConnectionLedger(): Promise<ConnectionLedgerEntry[]> {
  const connections = await asRequest("connections", fetchConnections());
  return Promise.all(
    connections.map(async (connection) => ({
      connection,
      snapshots: await asRequest("snapshots", fetchSnapshots(connection.id)),
    })),
  );
}
