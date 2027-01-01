import { test, expect } from "@playwright/test";
import { startFront } from "./busy-front";
import { routeHouse } from "./support";

/**
 * A browser repeats some answers by itself, on every connection it holds and
 * out of the page's sight: a query that used its whole time would use it
 * again. So the requests are counted where the server gets them.
 */
test("a query that runs past its time limit is sent once, and the page says why it stopped", async ({ page, context, baseURL }) => {
  const front = await startFront(baseURL!);
  // The browser names the address it is at by itself.
  await context.setExtraHTTPHeaders({});
  await routeHouse(context);
  const limit = (seconds: number | null) => page.request.patch(`${baseURL}/api/instance/settings`, {
    headers: { origin: new URL(baseURL!).origin }, data: { queryTimeoutS: seconds },
  });
  const queries = () => front.seen.filter((asked) => asked.method === "POST" && asked.path === "/api/query");
  try {
    expect((await limit(5)).status()).toBe(200);
    await page.goto(`${front.url}/sql`);
    // Several connections stand open and used, as after any page of the app.
    await page.evaluate(() => Promise.all(Array.from({ length: 6 }, () => fetch("/api/config", { cache: "no-store" }).then((answer) => answer.text()))));
    await page.locator(".cm-content").click();
    await page.keyboard.insertText("SELECT count(*) AS n FROM range(100000000) a, range(100000000) b WHERE (a.range * b.range) % 7 = 3");
    const answer = page.waitForResponse((each) => each.request().method() === "POST" && new URL(each.url()).pathname === "/api/query", { timeout: 60_000 });
    await page.keyboard.press("ControlOrMeta+Enter");
    const note = page.getByRole("region", { name: "Results", exact: true }).getByRole("alert");
    await expect(note).toContainText('The query exceeded the 5s timeout. Narrow it down. An admin can change "Query time limit".', { timeout: 60_000 });
    // The code is for a program to read, in the answer; the page has words.
    await expect(note).not.toContainText("query_timeout");
    const refused = await answer, { error } = await refused.json() as { error: { code: string } };
    expect([refused.status(), error.code]).toEqual([422, "query_timeout"]);
    expect(queries().map((asked) => asked.status)).toEqual([422]);
  } finally {
    await limit(null);
    await front.close();
  }
});
