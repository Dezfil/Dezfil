import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PgConnection } from "@/lib/metadata/connections";
import type { DataTable } from "@/lib/metadata/tables";
import { installDomHost, type HostElement } from "../testing/dom-host";
import { dismissRefresh } from "../table-page/refresh-runs";
import { ConnectionDetail } from "./ConnectionDetail";

/** What a connection's page says of its tables' refreshes: the words and the
 * rules of a table's own page. */
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => "/connections/c1" }));
vi.mock("@/components/use-upload-queue", () => ({ useUploadQueue: () => ({ entries: [], add: vi.fn(), dismiss: () => 0, current: () => ({ settled: true }), reset: vi.fn() }) }));
vi.mock("@/components/AddDataDialog", () => ({ AddDataDialog: () => null }));

const connection: PgConnection = {
  id: "c1", name: "City geodata", host: "db.example.test", port: 5432, database: "gis", username: "reader", ssl: true, sslVerify: false,
  createdAt: "2026-09-01T00:00:00.000Z", status: "connected", lastCheckedAt: "2026-10-01T00:00:00.000Z",
  lastCheckError: null, serverVersion: "PostgreSQL 16.4", postgisVersion: "3.4.3",
};
const table = (name: string) => ({
  id: name, name, file: `tables/${name}.parquet`, source: "postgis", sourceParams: { connectionId: "c1", connectionName: "City geodata", schema: "public", table: name },
  geometryColumn: "geom", geometryType: "POINT", rowCount: 3, createdAt: "2026-12-28T23:11:00", importedAt: "2026-12-28T23:11:00",
}) as unknown as DataTable;

let host: ReturnType<typeof installDomHost>;
let root: ReturnType<typeof createRoot>;
let container: HostElement;
let held: Record<string, DataTable>;
let answers: Record<string, () => Response | Promise<Response>>;
let asked: string[];
let state: PgConnection;
const open = async () => { await act(async () => root.render(<ConnectionDetail id="c1" />)); await flush(); };
const leave = async () => { await act(async () => root.render(<p>Elsewhere</p>)); await flush(); };
const flush = async () => { for (let i = 0; i < 8; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); }); };
const refusal = (status: number, code: string, message: string) => Response.json({ error: { code, message } }, { status });

beforeEach(async () => {
  host = installDomHost();
  Object.assign(host.window, { setTimeout, clearTimeout });
  vi.stubGlobal("self", { setTimeout, clearTimeout });
  held = { parcels: table("parcels"), roads: table("roads") };
  answers = {};
  asked = [];
  state = connection;
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input), name = url.split("/")[3];
    if (init?.method === "POST") { asked.push(name); return answers[name](); }
    if (url === "/api/config") return Response.json({ rules: { "connections.create": "everyone" } });
    if (url === "/api/account") return Response.json({ account: { id: "a1", isAdmin: false } });
    if (url === "/api/connections/postgis") return Response.json([state]);
    if (url === "/api/connections/postgis/c1/snapshots") return Response.json({ snapshots: Object.values(held) });
    return held[name] ? Response.json(held[name]) : refusal(404, "not_found", "Not found.");
  }));
  container = host.document.body.appendChild(host.document.createElement("div"));
  root = createRoot(container as unknown as Element);
  await open();
});
afterEach(async () => {
  await act(async () => root.unmount());
  for (const id of ["parcels", "roads"]) dismissRefresh(id);
  host.document.body.removeChild(container);
  vi.unstubAllGlobals();
  host.uninstall();
});
const press = async (name: string) => {
  await act(async () => container.querySelectorAll("button").find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name)!.click());
  await flush();
};
const notes = () => container.querySelectorAll("[data-refresh-outcome]").map((n) => n.textContent);

it("says of a refused refresh that the data is unchanged, and goes on to the next table", async () => {
  answers.parcels = () => refusal(502, "connection_failed", "The server did not answer.");
  answers.roads = () => { held.roads = { ...held.roads, file: "tables/new.parquet", rowCount: 4 }; return Response.json(held.roads); };
  await press("Refresh all");
  expect(asked).toEqual(["parcels", "roads"]);
  expect(notes()).toEqual(["parcels was not refreshed. Your data from 28 Dec 2026, 23:11 is still here, unchanged. Its connection “City geodata” failed.Technical detailThe server did not answer."]);
  expect(container.textContent).toContain("refresh failed");
  expect(container.textContent).toContain("4 rows");
});

it("does not call a lost answer a failure, and reads the list again on Reload", async () => {
  answers.parcels = () => new Response("<html>", { status: 504 });
  await press("Refresh parcels");
  expect(notes()).toEqual(["The answer got lost, so it is not known whether parcels was refreshed.Reload"]);
  expect(container.textContent).not.toContain("refresh failed");
  // The list has nothing new, so it is as little known as before.
  await press("Reload");
  expect(notes()).toHaveLength(1);
  held.parcels = { ...held.parcels, file: "tables/new.parquet", rowCount: 7 };
  await press("Reload");
  expect(notes()).toEqual([]);
  expect(container.textContent).toContain("7 rows");
});

it("counts one row as one", async () => {
  answers.parcels = () => { held.parcels = { ...held.parcels, file: "tables/new.parquet", rowCount: 1 }; return Response.json(held.parcels); };
  await press("Refresh parcels");
  expect(container.textContent).toContain("1 row · refreshed");
});

it("takes a table that is gone out of the list on Reload", async () => {
  answers.parcels = () => { delete held.parcels; return refusal(404, "not_found", "Deleted."); };
  await press("Refresh parcels");
  expect(notes()).toEqual(["parcels was deleted.Reload"]);
  await press("Reload");
  expect(container.textContent).not.toContain("parcels");
});

describe("after going elsewhere in the app and back", () => {
  it("a lost answer is still an open question, and a refusal still a refusal", async () => {
    answers.parcels = () => new Response("<html>", { status: 503 });
    answers.roads = () => refusal(502, "connection_failed", "The server did not answer.");
    await press("Refresh all");
    const said = notes();
    expect(said).toHaveLength(2);
    await leave();
    await open();
    expect(notes()).toEqual(said);
    // Refreshed elsewhere since: the note speaks of data that is no longer there.
    await leave();
    held.parcels = { ...held.parcels, file: "tables/new.parquet" };
    await open();
    expect(notes()).toEqual([said[1]]);
  });

  it("a refresh still runs, can be cancelled, and brings its rows and the connection's state", async () => {
    let finish!: (response: Response) => void;
    answers.parcels = () => new Promise((resolve) => { finish = resolve; });
    await press("Refresh parcels");
    await leave();
    await open();
    expect(container.textContent).toContain("refreshing…");
    await press("Cancel refreshing parcels");
    expect(container.textContent).not.toContain("refreshing…");
    expect(container.textContent).toContain("Refresh cancelled.");
    expect(notes()).toEqual([]);

    await press("Refresh parcels");
    await leave();
    await open();
    state = { ...connection, serverVersion: "PostgreSQL 17.1" };
    await act(async () => finish(Response.json({ ...held.parcels, file: "tables/new.parquet", rowCount: 9 })));
    await flush();
    expect(container.textContent).not.toContain("refreshing…");
    expect(container.textContent).toContain("9 rows");
    expect(container.textContent).toContain("17.1");
  });

  it("a refresh whose answer got lost shows the new data once it is there", async () => {
    let finish!: (response: Response) => void;
    answers.parcels = () => new Promise((resolve) => { finish = resolve; });
    await press("Refresh parcels");
    await leave();
    await open();
    held.parcels = { ...held.parcels, file: "tables/new.parquet", importedAt: "2026-12-30T09:00:00", rowCount: 8 };
    await act(async () => finish(new Response("<html>", { status: 504 })));
    await flush();
    expect(notes()).toEqual([]);
    expect(container.textContent).toContain("8 rows");
  });
});
