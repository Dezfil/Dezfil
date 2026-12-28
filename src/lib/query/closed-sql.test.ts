import { expect, it, vi } from "vitest";
import { connectQueryInstance } from "@/lib/duckdb";

/** A trimming that is wrong about what is code. The engine's word counts. */
const trimmed = vi.hoisted(() => ({ to: (sql: string) => sql }));
vi.mock("./compile", async (original) => ({ ...await original<typeof import("./compile")>(), wrappable: (sql: string) => trimmed.to(sql) }));

it("refuses a statement that was trimmed into another one", async () => {
  const { closedSql } = await import("./sql-tree"), conn = await connectQueryInstance();
  const cut = (sql: string, to: string) => { trimmed.to = (text) => text === sql ? to : text; return closedSql(conn, sql); };
  try {
    await expect(cut("SELECT 1 AS a, 2 AS b", "SELECT 1 AS a")).rejects.toMatchObject({ code: "sql_rejected", status: 400 });
    await expect(cut("SELECT 1 AS a -- b", "SELECT 1 AS a -- b")).rejects.toMatchObject({ code: "sql_rejected" });
    await expect(cut("SELECT 'a' AS a", "SELECT 'a")).rejects.toMatchObject({ code: "sql_rejected" });
    await expect(cut("SELECT 1 AS a", "SELECT 1 AS a) AS p, (SELECT 1 AS a")).rejects.toMatchObject({ code: "sql_rejected" });
    // One that a second trimming would cut again.
    trimmed.to = (sql) => sql.replace(/;$/, "");
    await expect(closedSql(conn, "SELECT 1 AS a;;")).rejects.toMatchObject({ code: "sql_rejected" });
    await expect(closedSql(conn, "SELECT 1 AS a;")).resolves.toBe("SELECT 1 AS a");
  } finally { conn.disconnectSync(); }
});
