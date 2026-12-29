import { afterAll, beforeEach, expect, it, vi } from "vitest";
import { gateRequest } from "@/lib/auth/gate";
import { authenticateSession } from "@/lib/auth/credentials";
import { authenticateBearer } from "@/lib/auth/delegation";
import { requireRequestScope } from "@/lib/auth/scope-http";
import { socketRequest } from "@/lib/assistant/testing/socket-request";
import { renderRequestHeaders } from "@/lib/export/render-credentials";
import * as metadata from "@/lib/metadata/db";
import { erasureLedger } from "../../../test-support/account-erasure-ledger";
import { implementedRoutes } from "../../../test-support/api-route-inventory";
import { mintPictureCredential } from "@/lib/pictures/credential";
import { admitTablePass, issueTablePass, revokeTablePass, tablePicturePage } from "./pass";

const f = erasureLedger();
vi.spyOn(metadata, "metadataDb").mockReturnValue(f.db);
afterAll(() => { vi.restoreAllMocks(); f.dispose(); });

const table = { id: "dataset-target", ownerId: "target", file: "tables/target.parquet" };
const page = tablePicturePage(table.id);
const request = (secret: string, path: string, method = "GET") => socketRequest(new Request(`http://example.test${path}`, { method, headers: { "x-dezfil-picture-work": secret } }));
const door = (secret: string, path: string, method = "GET") => gateRequest(request(secret, path, method)).status;
let pass: string;
beforeEach(() => { pass = issueTablePass(table, Date.now() + 60_000); });

it("opens its own table's page and the files every page needs, and nothing of the API", () => {
  for (const path of [page, "/_next/static/chunks/main.js"]) expect(door(pass, path), path).toBe(200);
  expect(door(pass, page, "HEAD")).toBe(200);
  for (const method of ["POST", "PUT", "DELETE"]) expect(door(pass, page, method), method).toBe(401);
  for (const path of [tablePicturePage("dataset-target-near"), `${page}/more`, `${page}x`, "/render/table", "/render/target-in-target", "/render/check", "/", "/data", `/data/same_dataset`]) {
    expect(door(pass, path), path).toBe(401);
  }
  const routes = implementedRoutes();
  expect(routes.length).toBeGreaterThan(100);
  for (const { path, method } of routes) for (const id of [table.id, "same_dataset"]) {
    const address = path.replaceAll(/\{[^}]+\}/g, id);
    expect(door(pass, address, method.toUpperCase()), `${method} ${address}`).toBe(401);
  }
});

it("is no sign-in: neither a session, a token nor a map picture's pass, at the door or in a handler", () => {
  expect(authenticateBearer(pass, f.db)).toBeNull();
  expect(authenticateSession(pass, f.db)).toBeNull();
  for (const path of [`/api/tables/${table.id}`, `/api/tables/${table.id}/features`, "/api/maps/target-in-target", page]) {
    expect(() => requireRequestScope(request(pass, path)), path).toThrow();
  }
  // And a map picture's pass is none for a table.
  const map = mintPictureCredential("target-in-target", Date.now() + 60_000, f.db);
  expect(admitTablePass(request(map, page))).toBe(false);
  expect(door(map, page)).toBe(401);
});

it("goes to this server alone, and takes the place of whatever the page would send", () => {
  const sent = { cookie: "old", authorization: "old", "x-dezfil-picture-work": "old", accept: "image/png" };
  expect(renderRequestHeaders(`http://example.test${page}`, "http://example.test", pass, sent)).toEqual({ accept: "image/png", "x-dezfil-picture-work": pass });
  expect(renderRequestHeaders("https://tiles.example/style.json", "http://example.test", pass, sent)).toEqual({ accept: "image/png" });
  revokeTablePass(pass);
  expect(renderRequestHeaders(`http://example.test${page}`, "http://example.test", pass, {})).toBeNull();
});

it.each([
  ["it is revoked", () => { revokeTablePass(pass); }, null],
  ["its time is over", () => { vi.spyOn(Date, "now").mockReturnValue(Date.now() + 60_001); }, null],
  ["the table has other data", () => f.db.prepare("UPDATE data_tables SET file = 'tables/new.parquet' WHERE id = ?").run(table.id),
    () => f.db.prepare("UPDATE data_tables SET file = ? WHERE id = ?").run(table.file, table.id)],
  ["the owner's account is not active", () => f.db.prepare("UPDATE accounts SET status = 'deactivated' WHERE id = 'target'").run(),
    () => f.db.prepare("UPDATE accounts SET status = 'active' WHERE id = 'target'").run()],
  ["the table is gone", () => f.db.prepare("DELETE FROM data_tables WHERE id = ?").run(table.id), null],
] as const)("opens nothing once %s", (_, happens, undo) => {
  expect(door(pass, page)).toBe(200);
  happens();
  expect(door(pass, page)).toBe(401);
  expect(door(`${pass}x`, page)).toBe(401);
  undo?.();
  vi.mocked(Date.now).mockRestore?.();
});
