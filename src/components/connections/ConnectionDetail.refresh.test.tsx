import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { PgConnection } from "@/lib/metadata/connections";
import type { DataTable } from "@/lib/metadata/tables";
import { installDomHost, type HostElement } from "../testing/dom-host";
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
const flush = async () => { for (let i = 0; i < 8; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); }); };
const refusal = (status: number, code: string, message: string) => Response.json({ error: { code, message } }, { status });

beforeEach(async () => {
  host = installDomHost();
  Object.assign(host.window, { setTimeout, clearTimeout });
  vi.stubGlobal("self", { setTimeout, clearTimeout });
  held = { parcels: table("parcels"), roads: table("roads") };
  answers = {};
  asked = [];
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input), name = url.split("/")[3];
    if (init?.method === "POST") { asked.push(name); return answers[name](); }
    if (url === "/api/config") return Response.json({ rules: { "connections.create": "everyone" } });
    if (url === "/api/account") return Response.json({ account: { id: "a1", isAdmin: false } });
    if (url === "/api/connections/postgis") return Response.json([connection]);
    if (url === "/api/connections/postgis/c1/snapshots") return Response.json({ snapshots: Object.values(held) });
    return held[name] ? Response.json(held[name]) : refusal(404, "not_found", "Not found.");
  }));
  container = host.document.body.appendChild(host.document.createElement("div"));
  root = createRoot(container as unknown as Element);
  await act(async () => root.render(<ConnectionDetail id="c1" />));
  await flush();
});
afterEach(async () => {
  await act(async () => root.unmount());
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
  held.parcels = { ...held.parcels, rowCount: 7 };
  await press("Reload");
  expect(notes()).toEqual([]);
  expect(container.textContent).toContain("7 rows");
});

it("takes a table that is gone out of the list on Reload", async () => {
  answers.parcels = () => { delete held.parcels; return refusal(404, "not_found", "Deleted."); };
  await press("Refresh parcels");
  expect(notes()).toEqual(["parcels was deleted.Reload"]);
  await press("Reload");
  expect(container.textContent).not.toContain("parcels");
});
