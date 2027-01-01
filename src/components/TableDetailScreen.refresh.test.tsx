// The page of an imported table while it is refreshed, mounted: what is said, what stays on the
// screen, and what is still there after going elsewhere in the app and back.
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TableInspection } from "./api";
import { dismissRefresh } from "./table-page/refresh-runs";
import { installDomHost, type HostElement } from "./testing/dom-host";
import { TableDetailScreen } from "./TableDetailScreen";

const router = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/tables/roads" }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
vi.mock("./builder/drawer/use-recipes", () => ({ useRecipes: () => ({ recipes: [], error: null, reload: vi.fn() }) }));
vi.mock("./TablePreviewMap", () => ({ TablePreviewMap: ({ file }: { file?: string }) => <div data-page-map={file} /> }));
vi.mock("./shell/PlainCrumbTail", () => ({ PlainCrumbTail: () => null }));

const roads: TableInspection = {
  id: "t1", name: "roads", sourceFilename: null, file: "tables/old.parquet", format: "csv", geometryColumn: "geometry", geometryType: "LINESTRING",
  crsAssumed: false, headerSuspect: false, rowCount: 3, source: "url", sourceParams: { url: "https://example.test/roads.csv" },
  createdAt: "2026-10-01T10:00:00", importedAt: "2026-12-28T23:11:00", columns: [], preview: [], sizeBytes: 1024, projectIds: [], inputs: null,
  owner: { name: "Bo", sqlName: "bo" }, qualifiedName: "roads",
};
const fresh = { ...roads, file: "tables/new.parquet", importedAt: "2026-12-29T09:00:00" };
const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const refusal = (status: number, code: string, message: string) => answer(status, { error: { code, message } });
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("a table's page while it is refreshed", () => {
  let host: ReturnType<typeof installDomHost>;
  let container: HostElement;
  let root: ReturnType<typeof createRoot>;
  /** What the server holds, and what it answers to the refresh. */
  let held: TableInspection | null;
  let connections: unknown[];
  let answers: ((value: Response | Promise<never>) => void)[];
  let sent: (string | undefined)[];
  /** What answers in the server's place when the table is read. */
  let unreadable: (() => Response) | null;

  beforeEach(() => {
    host = installDomHost();
    held = roads;
    connections = [];
    answers = [];
    sent = [];
    unreadable = null;
    router.push.mockClear();
    vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
      if (init?.method === "POST") {
        sent.push(init.body as string | undefined);
        return new Promise<Response>((resolve) => answers.push(resolve));
      }
      if (input === "/api/connections/postgis") return answer(200, connections);
      if (input !== "/api/tables/roads") throw new Error(`unexpected fetch ${input}`);
      if (unreadable) return unreadable();
      return held ? answer(200, held) : refusal(404, "not_found", "Not found.");
    }));
    container = host.document.body.appendChild(host.document.createElement("div"));
    root = createRoot(container as unknown as Element);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    dismissRefresh("t1");
    vi.unstubAllGlobals();
    host.document.body.removeChild(container);
    host.uninstall();
  });

  const open = () => act(async () => { root.render(<TableDetailScreen name="roads" />); await flush(); });
  const leave = () => act(async () => { root.render(<p>Elsewhere</p>); await flush(); });
  const button = (name: string) => container.querySelectorAll("button").find((b) => (b.getAttribute("aria-label") ?? b.textContent) === name);
  const press = (name: string) => act(async () => { button(name)!.click(); await flush(); });
  const reply = (value: Response | Promise<never>) => act(async () => { answers.shift()!(value); await flush(); await flush(); });
  const status = () => container.querySelector("[data-refresh-status]")?.textContent;
  const note = () => container.querySelector("[data-refresh-outcome]");
  const REFRESH = "Re-run the stored import";
  const KEPT = "roads was not refreshed. Your data from 28 Dec 2026, 23:11 is still here, unchanged.";

  it("says that it runs and keeps the table on the screen, then shows the new data", async () => {
    await open();
    expect(status()).toBe("");
    await press(REFRESH);
    expect(status()).toBe("Refreshing roads. You can keep using it. It changes when all the new data is here.");
    expect(button(REFRESH)!.getAttribute("aria-disabled")).toBe("true");
    expect(container.querySelector("[data-page-map]")?.getAttribute("data-page-map")).toBe("tables/old.parquet");
    // Pressed again, nothing starts.
    await press(REFRESH);
    expect(answers).toHaveLength(1);
    held = fresh;
    await reply(answer(200, fresh));
    expect(container.textContent).not.toContain("Reading table");
    expect(container.querySelector("[data-page-map]")?.getAttribute("data-page-map")).toBe("tables/new.parquet");
    expect(status()).toBe("roads was refreshed.");
    expect(note()).toBeNull();
  });

  it("after a refusal says that the data is unchanged, with what is wrong at the link, and tries again", async () => {
    await open();
    await press(REFRESH);
    await reply(refusal(502, "remote_fetch_failed", "The address answered 500."));
    expect(note()?.querySelector("p")?.textContent).toBe(`${KEPT} The address answered 500.`);
    expect(note()?.querySelector("details")).toBeNull();
    expect(container.querySelector("h1")?.textContent).toBe("roads");
    await press("Try again");
    expect(note()).toBeNull();
    expect(host.document.activeElement).toBe(button(REFRESH));
    expect(status()).toContain("Refreshing roads.");
  });

  it("is still running, and still has its answer, when one comes back to the page", async () => {
    await open();
    await press(REFRESH);
    await leave();
    await open();
    expect(status()).toContain("Refreshing roads.");
    await leave();
    await reply(refusal(400, "sql_error", "Binder Error: no such thing."));
    await open();
    expect(note()?.querySelector("p")?.textContent).toBe(KEPT);
    expect(note()?.querySelector("details")?.textContent).toContain("Binder Error: no such thing.");
    // Refreshed elsewhere since: the note speaks of data that is no longer there.
    await leave();
    held = fresh;
    await open();
    expect(note()).toBeNull();
  });

  it("does not know after a lost answer, unless the new data is there", async () => {
    await open();
    await press(REFRESH);
    await reply(new Response("<html>504</html>", { status: 504 }));
    expect(note()?.querySelector("p")?.textContent).toBe("The answer got lost, so it is not known whether roads was refreshed.");
    // The refresh went on without its answer: reading the table shows it.
    held = fresh;
    await press("Reload");
    expect(note()).toBeNull();
    expect(container.querySelector("[data-page-map]")?.getAttribute("data-page-map")).toBe("tables/new.parquet");

    held = { ...fresh, file: "tables/newest.parquet", importedAt: "2026-12-30T09:00:00" };
    await press(REFRESH);
    await reply(Promise.reject(new TypeError("Failed to fetch")) as Promise<never>);
    expect(note()).toBeNull();
    expect(container.querySelector("[data-page-map]")?.getAttribute("data-page-map")).toBe("tables/newest.parquet");
  });

  const page = (status: number) => () => new Response("<html>", { status, headers: { "content-type": "text/html" } });
  it.each<[string, () => Response]>([
    ["a proxy is busy", page(503)],
    ["a proxy was asked too often", page(429)],
    ["a proxy gave up", page(504)],
    ["a proxy answers in a form of its own", () => answer(503, { error: { code: "503", message: "Service unavailable." } })],
    ["the answer is empty", () => new Response(null, { status: 502 })],
  ])("does not say that the data is unchanged where %s: the refresh may still go on", async (_, proxy) => {
    await open();
    await press(REFRESH);
    await reply(proxy());
    expect(note()?.querySelector("p")?.textContent).toBe("The answer got lost, so it is not known whether roads was refreshed.");
  });

  it("does not take a proxy's \"not found\" for a table that was deleted", async () => {
    await open();
    await press(REFRESH);
    unreadable = page(404);
    await reply(page(504)());
    expect(note()?.querySelector("p")?.textContent).toBe("The answer got lost, so it is not known whether roads was refreshed.");
  });

  it("names the failed connection and leads there", async () => {
    held = { ...roads, source: "postgis", sourceParams: { connectionId: "c1", connectionName: "Old name", schema: "public", table: "roads" } };
    connections = [{ id: "c1", name: "City geodata", status: "failing" }];
    await open();
    await press(REFRESH);
    await reply(refusal(502, "connection_failed", "The server did not answer."));
    expect(note()?.querySelector("p")?.textContent).toBe(`${KEPT} Its connection “City geodata” failed.`);
    expect(button("Try again")).toBeUndefined();
    await press("Open connection");
    expect(router.push).toHaveBeenCalledWith("/connections/c1");
  });

  it("says that the table is gone, and leads back", async () => {
    await open();
    await press(REFRESH);
    held = null;
    await reply(refusal(404, "not_found", "Deleted while the refresh ran."));
    expect(note()?.querySelector("p")?.textContent).toBe("roads was deleted.");
    await press("Back to Data");
    expect(router.push).toHaveBeenCalledWith("/data");
  });

  it("speaks of the tables imported with it", async () => {
    held = { ...roads, refreshedWith: 2 };
    await open();
    await press(REFRESH);
    expect(status()).toContain("Refreshing roads and the tables imported with it. You can keep using them.");
  });
});
