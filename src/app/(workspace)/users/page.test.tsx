import type { Database } from "better-sqlite3";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UsersScreen } from "@/components/users/UsersScreen";
import { gateRequest } from "@/lib/auth/gate";
import { GET as listUsers } from "@/app/api/users/route";
import * as metadata from "@/lib/metadata/db";
import { testAccountRequest, testAccountScope } from "@/lib/test-support/accounts";
import UsersPage from "./page";

/**
 * Everyone may open the address of the Users page; who sees the people is
 * decided on the server. A member gets a page of the app that says so, and
 * nothing in it is an admin's: the list itself is the API's to refuse.
 */

const who = vi.hoisted(() => ({ account: "", db: null as unknown }));
const visit = (path: string) => testAccountRequest(new Request(`http://instance.test${path}`), who.db as Database, who.account);
vi.mock("next/headers", () => ({ headers: async () => visit("/users").headers }));

let db: Database;
beforeEach(() => {
  db = metadata.open(":memory:");
  who.db = db;
  vi.spyOn(metadata, "metadataDb").mockReturnValue(db);
  for (const id of ["ada", "bo", "cy"]) testAccountScope(db, id);
  db.prepare("UPDATE accounts SET is_admin = (id = 'ada')").run();
});
afterEach(() => { vi.restoreAllMocks(); db.close(); });

const opened = async () => (await UsersPage()) as ReactElement;

describe("the Users page", () => {
  it("tells a member that only admins see it, and leads back", async () => {
    who.account = "bo";
    expect(gateRequest(visit("/users")).headers.get("x-middleware-next")).toBe("1");
    const page = await opened(), markup = renderToStaticMarkup(page);
    expect(markup).toContain("Only admins can see this page.");
    expect(markup).toMatch(/<a [^>]*href="\/"[^>]*>Go to Home<\/a>/);
  });

  it("hands a member no part of the admins' page, and no other person", async () => {
    who.account = "bo";
    const page = await opened(), markup = renderToStaticMarkup(page);
    expect(page.type).not.toBe(UsersScreen);
    expect(markup).not.toMatch(/Invite|Search|Role|<input|<button/);
    for (const { name, email } of db.prepare("SELECT name, email FROM accounts").all() as { name: string; email: string }[]) {
      expect(markup).not.toContain(email);
      expect(JSON.stringify(page.props)).not.toContain(email);
      expect(JSON.stringify(page.props)).not.toContain(name);
    }
  });

  it("still refuses a member the list", async () => {
    who.account = "bo";
    for (const answer of [gateRequest(visit("/api/users")), await listUsers(visit("/api/users"))]) {
      expect(answer.status).toBe(403);
      expect(await answer.json()).toMatchObject({ error: { code: "forbidden" } });
    }
  });

  it("opens the people for an admin, and closes them for one who is no longer an admin", async () => {
    who.account = "ada";
    expect((await opened()).type).toBe(UsersScreen);
    db.prepare("UPDATE accounts SET is_admin = (id = 'cy')").run();
    expect((await opened()).type).not.toBe(UsersScreen);
  });
});
