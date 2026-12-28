import type { Database } from "better-sqlite3";
import type { ReactElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ConnectionsLedger } from "@/components/connections/ConnectionsLedger";
import * as metadata from "@/lib/metadata/db";
import { writeStoredSettings } from "@/lib/settings/store";
import { testAccountScope } from "@/lib/test-support/accounts";

/**
 * The Connections page is served with the rule's word on who may add one, so
 * that the page never offers what the rule holds back while it is read, and
 * the sentence under the title never pushes the toolbar down.
 */

const who = vi.hoisted(() => ({ account: "ada" }));
vi.mock("@/lib/auth/scope-page", () => ({ requirePageScope: async () => ({ accountId: who.account }) }));

let db: Database;
beforeEach(() => {
  db = metadata.open(":memory:");
  vi.spyOn(metadata, "metadataDb").mockReturnValue(db);
  for (const id of ["ada", "bo"]) testAccountScope(db, id);
  db.exec("UPDATE accounts SET is_admin = (id = 'ada')");
});
afterEach(() => { vi.restoreAllMocks(); db.close(); });

const handed = async (account: string) => {
  who.account = account;
  const { default: ConnectionsPage } = await import("./page");
  const page = (await ConnectionsPage()) as ReactElement<{ refusal?: unknown }>;
  expect(page.type).toBe(ConnectionsLedger);
  return page.props.refusal;
};

it("hands the list the sentence for whom the rule holds back, and nothing else", async () => {
  expect([await handed("ada"), await handed("bo")]).toEqual([null, null]);
  writeStoredSettings({ "connections.create": "admins" }, db);
  expect([await handed("ada"), await handed("bo")]).toEqual([null, "Only admins can add database connections on this instance."]);
});
