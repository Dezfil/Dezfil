import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TIMEOUT_RELATIONSHIP } from "@/lib/settings/relationships";
import { installDomHost, type HostElement } from "../testing/dom-host";
import { LimitsTab } from "./LimitsTab";
import { instanceReadFixture } from "./read-fixture";
import { SETTLE_MS } from "./save-unit";

vi.mock("next/link", () => ({
  default: ({ href, children, className }: { href: string; children: ReactNode; className?: string }) => <a href={href} className={className}>{children}</a>,
}));

/**
 * Limits: six cards drawn from the configuration read, each number kept
 * as it changes through the write, the capacities taken from the write's
 * response. The server is a fake that applies a write the way the
 * foundation does (a null returns the default), refuses the timeout
 * relationship in the server's own words, and answers with the whole read.
 */

let stored: Record<string, unknown>;
let pinned: Record<string, unknown>;
let capacities: { geocodeRows: number; isochroneOrigins: number };
let counts: { maps: number; projects: number; people: number };
let refuse: { status: number; code: string; message: string } | null;
let failRead: boolean;
let requests: { url: string; method: string; body: unknown }[];
let host: ReturnType<typeof installDomHost>;
let root: ReturnType<typeof createRoot>;
let container: HostElement;

function answer() {
  return instanceReadFixture({
    ...Object.fromEntries(Object.entries(stored).filter(([, value]) => value !== null).map(([key, value]) => [key, { value, source: "stored", storedValue: value }])),
    ...Object.fromEntries(Object.entries(pinned).map(([key, value]) => [key, { value, source: "environment", locked: true }])),
  }, { capacities, instanceLimits: {
    maps: { key: "mapsLimit", limit: Number(pinned.mapsLimit ?? stored.mapsLimit ?? 0), count: counts.maps },
    projects: { key: "projectsLimit", limit: Number(pinned.projectsLimit ?? stored.projectsLimit ?? 0), count: counts.projects },
    people: { key: "peopleLimit", limit: Number(pinned.peopleLimit ?? stored.peopleLimit ?? 0), count: counts.people },
    tokenLifetimeMax: "none",
  } });
}

beforeEach(() => {
  stored = {}; pinned = {}; refuse = null; failRead = false; requests = [];
  capacities = { geocodeRows: 27, isochroneOrigins: 13 };
  counts = { maps: 12, projects: 3, people: 1250 };
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? "GET", body = init.body ? JSON.parse(String(init.body)) : undefined;
    requests.push({ url, method, body });
    if (url === "/api/instance/settings" && method === "GET") {
      return failRead ? Response.json({ error: { code: "internal", message: "Settings could not be read." } }, { status: 500 }) : Response.json(answer());
    }
    if (url === "/api/instance/settings" && method === "PATCH") {
      if (refuse) return Response.json({ error: { code: refuse.code, message: refuse.message } }, { status: refuse.status });
      const next = { ...stored, ...body as Record<string, unknown> };
      const query = Number(next.queryTimeoutS ?? 60), run = Number(next.operationTimeoutS ?? 600);
      if (query >= run) return Response.json({ error: { code: "invalid_request", message: TIMEOUT_RELATIONSHIP } }, { status: 400 });
      stored = next;
      return Response.json(answer());
    }
    return Response.json({ error: { code: "not_found", message: "Not found." } }, { status: 404 });
  }));
  host = installDomHost();
  container = host.document.createElement("div");
  host.document.body.appendChild(container);
  root = createRoot(container as unknown as Element);
});
afterEach(() => {
  act(() => root.unmount());
  host.uninstall();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function settle() {
  for (let i = 0; i < 4; i += 1) await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
}
async function open() {
  await act(async () => root.render(<LimitsTab />));
  await settle();
}
const cards = () => container.querySelectorAll("section");
const card = (title: string) => cards().find(section => section.querySelector("h2")?.textContent === title)!;
const row = (label: string) => container.querySelector(`[id="${container.querySelectorAll("b").find(b => b.textContent === label)!.id.replace(/-label$/, "")}"]`)!;
const field = (label: string) => container.querySelectorAll("input").find(input => input.getAttribute("aria-label") === label)!;
const select = (label: string) => container.querySelectorAll("select").find(element => element.getAttribute("aria-label") === label)!;
const chosen = (label: string) => (props(select(label)) as unknown as { value: string }).value;
const choose = (label: string, value: string) => act(async () => props(select(label)).onChange({ target: { value } }));
function props(element: HostElement) {
  const key = Object.keys(element).find(name => name.startsWith("__reactProps$"))!;
  return (element as unknown as Record<string, Record<string, (event: unknown) => void>>)[key];
}
const typed = { inputType: "insertText" };
const type = (label: string, text: string) => act(async () => props(field(label)).onChange({ target: { value: text }, nativeEvent: typed }));
const stepTo = (label: string, text: string) => act(async () => props(field(label)).onChange({ target: { value: text }, nativeEvent: {} }));
const leave = (label: string) => act(async () => props(field(label)).onBlur({}));
const enter = (label: string) => act(async () => props(field(label)).onKeyDown({ key: "Enter", preventDefault() {}, nativeEvent: {} }));
const writes = () => requests.filter(request => request.method === "PATCH").map(request => request.body);
const buttons = (scope: HostElement) => scope.querySelectorAll("button").map(button => button.textContent);
const press = (scope: HostElement, label: string) => act(async () => { scope.querySelectorAll("button").find(button => button.textContent === label)!.click(); });
const saved = (label: string) => row(label).querySelectorAll('[role="status"]').map(element => element.textContent);

describe("Limits", () => {
  it("draws the six cards from the configuration read, each row under its label with the read's unit and range", async () => {
    await open();
    expect(requests.map(request => request.url)).toEqual(["/api/instance/settings"]);
    expect(cards().map(section => section.querySelector("h2")!.textContent)).toEqual(["Imports", "Queries", "Tools", "Image export", "Public requests", "This instance"]);
    expect(field("Data processing time limit").value).toBe("3600");
    expect([field("Data processing time limit").getAttribute("min"), field("Data processing time limit").getAttribute("max")]).toEqual(["60", "21600"]);
    expect(field("Bytes drawn per layer").value).toBe("134,217,728 bytes");
    expect(field("Bytes drawn per layer").disabled).toBe(true);
    expect(field("Query time limit").value).toBe("60");
    expect([field("Query time limit").getAttribute("min"), field("Query time limit").getAttribute("max")]).toEqual(["5", "600"]);
    expect(row("Query time limit").textContent).toContain("seconds");
    expect(row("Query time limit").textContent).toContain("Also applies to inspection, previews and published maps.");
    expect([field("Tools waiting").getAttribute("min"), field("Tools waiting").getAttribute("max")]).toEqual(["1", "200"]);
    // A count has no unit after it, and a rate window reads as the page says it.
    expect(row("Tools running at once").textContent).toBe("Tools running at onceThey share the query engine’s memory.");
    expect(row("Tools waiting").textContent).toBe("Tools waiting");
    expect(row("Images at once").textContent).toBe("Images at once");
    expect(row("Requests per visitor").textContent).toBe("Requests per visitorevery 10 seconds");
    expect(row("Tile requests per visitor").textContent).toBe("Tile requests per visitorevery 10 seconds");
    expect(row("OpenStreetMap area").textContent).toContain("km²");
    const editable = container.querySelectorAll("input").filter(input => !input.disabled);
    expect(editable).toHaveLength(19);
    expect(editable.every(input => input.getAttribute("type") === "number")).toBe(true);
  });

  it("keeps a typed number on leaving the field or Enter, and shows Saved only once the write is answered", async () => {
    await open();
    await type("Query time limit", "90");
    expect(writes()).toEqual([]);
    expect(buttons(card("Queries"))).not.toContain("Save");
    await leave("Query time limit");
    await settle();
    expect(writes()).toEqual([{ queryTimeoutS: 90 }]);
    expect(saved("Query time limit")).toEqual(["Saved"]);
    await type("Rows shown in results", "2000");
    await enter("Rows shown in results");
    await settle();
    expect(writes()[1]).toEqual({ previewRows: 2000 });
  });

  it("keeps a stepped number at once, sending only the value the steps settle on", async () => {
    await open();
    vi.useFakeTimers();
    for (const value of ["2", "3", "4"]) await stepTo("Images at once", value);
    expect(writes()).toEqual([]);
    await act(async () => { await vi.advanceTimersByTimeAsync(SETTLE_MS); });
    expect(writes()).toEqual([{ exportRenderConcurrency: 4 }]);
  });

  it("refuses a number outside the read's range before any request, with the red line under its row", async () => {
    await open();
    await type("Time limit per image", "301");
    await leave("Time limit per image");
    await settle();
    expect(writes()).toEqual([]);
    expect(row("Time limit per image").textContent).toContain("Enter a number from 10 to 300.");
    expect(field("Time limit per image").getAttribute("aria-invalid")).toBe("true");
  });

  it("says it politely as the field is left, takes no focus, and never talks over the person", async () => {
    await open();
    const status = () => row("Time limit per image").querySelector('[aria-live="polite"]')!;
    expect(status().textContent).toBe("");
    await type("Time limit per image", "301");
    expect(status().textContent).toBe("");
    const next = field("Images at once");
    act(() => next.focus());
    await leave("Time limit per image");
    await settle();
    expect(status().textContent).toBe("Enter a number from 10 to 300.");
    expect(row("Time limit per image").querySelector('[role="alert"]')).toBeNull();
    expect(host.document.activeElement).toBe(next);
    const message = container.querySelector(`[id="${field("Time limit per image").getAttribute("aria-describedby")}"]`)!;
    expect(message.textContent).toBe("Enter a number from 10 to 300.");
    expect(message.querySelector("svg")).not.toBeNull();
  });

  it("names the storage threshold as a fixed row of This instance, with nothing to change and no second read", async () => {
    await open();
    expect(field("Storage full at").disabled).toBe(true);
    expect(field("Storage full at").value).toBe("512 MB free or less");
    expect(row("Storage full at").textContent).toBe("Storage full atUploads, imports and exports stop. Reading and deleting keep working.");
    expect(card("This instance").textContent).toContain("Storage full at");
    expect(requests.map(request => request.url)).toEqual(["/api/instance/settings"]);
  });

  it("draws the feature cap and the largest image fixed, and a setting the environment pins locked", async () => {
    pinned = { uploadMaxMb: 8192, operationConcurrency: 3 };
    await open();
    // A pinned count reads bare, as the page writes every count.
    expect(field("Tools running at once").disabled).toBe(true);
    expect(field("Tools running at once").value).toBe("3");
    expect(field("Features drawn per layer").disabled).toBe(true);
    expect(field("Features drawn per layer").value).toBe("250,000 features");
    expect(row("Features drawn per layer").textContent).toContain("Changes with DEZFIL_RENDER_CAP_FEATURES when the server restarts.");
    expect(field("Largest image").disabled).toBe(true);
    expect(field("Largest image").value).toBe("4,096 px per side");
    expect(row("Largest image").textContent).toBe("Largest image");
    expect(field("Largest upload").disabled).toBe(true);
    expect(field("Largest upload").value).toBe("8,192 MB");
    expect(row("Largest upload").textContent).toContain("Set in the server's environment by DEZFIL_UPLOAD_MAX_MB.");
    // Pinned at a value other than its default, it still offers no Reset.
    expect(buttons(card("Imports"))).not.toContain("Reset to defaults");
  });

  it("marks a capacity Not set up while the read reports its service's address unset, linking to the address row on Data & services", async () => {
    pinned = { isochroneUrl: { set: true, origin: "https://travel.example" } };
    await open();
    expect(row("Geocode addresses").textContent).toContain("Up to 27 addresses per run");
    expect(row("Geocode addresses").textContent).toContain("Not set up");
    expect(row("Travel-time area").textContent).toContain("Up to 13 origins per run");
    expect(row("Travel-time area").textContent).not.toContain("Not set up");
    // Not set up leads to where the address is set.
    const link = row("Geocode addresses").querySelector("a")!;
    expect([link.textContent, link.getAttribute("href")]).toEqual(["Not set up", "/settings/data#set-geocoder-address"]);
    expect(row("Travel-time area").querySelector("a")).toBeNull();
    pinned = {};
    await act(async () => root.unmount());
    root = createRoot(container as unknown as Element);
    await open();
    const travel = row("Travel-time area").querySelector("a")!;
    expect([travel.textContent, travel.getAttribute("href")]).toEqual(["Not set up", "/settings/data#set-travel-address"]);
  });

  it("draws no mark when the read does not say whether a service is set up", async () => {
    const read = answer();
    const settings = Object.fromEntries(Object.entries(read.settings).filter(([key]) => key !== "geocoderUrl" && key !== "isochroneUrl"));
    vi.mocked(fetch).mockImplementation(async () => Response.json({ ...read, settings }));
    await open();
    expect(row("Geocode addresses").textContent).not.toContain("Not set up");
    expect(row("Travel-time area").textContent).not.toContain("Not set up");
  });

  it("takes the capacities from the write's response, never from what is typed", async () => {
    await open();
    expect(row("Geocode addresses").textContent).toContain("Up to 27 addresses per run");
    expect(row("Travel-time area").textContent).toContain("Up to 13 origins per run");
    await type("Time limit per tool run", "70");
    expect(row("Geocode addresses").textContent).toContain("Up to 27 addresses per run");
    capacities = { geocodeRows: 1, isochroneOrigins: 0 };
    await leave("Time limit per tool run");
    await settle();
    expect(writes()).toEqual([{ operationTimeoutS: 70 }]);
    expect(row("Geocode addresses").textContent).toContain("Up to 1 address per run");
    expect(row("Travel-time area").textContent).toContain("None at these limits");
    // A limit in another card answers with the capacities too.
    capacities = { geocodeRows: 3, isochroneOrigins: 1 };
    await type("Query time limit", "50");
    await leave("Query time limit");
    await settle();
    expect(row("Geocode addresses").textContent).toContain("Up to 3 addresses per run");
    expect(row("Travel-time area").textContent).toContain("Up to 1 origin per run");
  });

  it("shows the server's refusal between the two time limits under the row's label, never the API's key, and keeps nothing", async () => {
    stored = { operationTimeoutS: 90 };
    await open();
    await type("Query time limit", "90");
    await leave("Query time limit");
    await settle();
    expect(writes()).toEqual([{ queryTimeoutS: 90 }]);
    const text = row("Query time limit").textContent;
    expect(text).toContain("Query time limit must be less than Time limit per tool run.");
    expect(text).not.toMatch(/queryTimeoutS|operationTimeoutS/);
    expect(saved("Query time limit")).toEqual([]);
    expect(field("Query time limit").value).toBe("90");
    expect(stored.queryTimeoutS).toBeUndefined();
  });

  it("draws a refusal that names no row as the card's error note, in the rows' words", async () => {
    await open();
    refuse = { status: 409, code: "setting_locked", message: "remoteMaxMb: Locked by DEZFIL_REMOTE_MAX_MB." };
    await type("Largest link import", "4096");
    await leave("Largest link import");
    await settle();
    const note = card("Imports").querySelector('[role="alert"]')!;
    expect(note.textContent).toContain("Largest link import: Locked by DEZFIL_REMOTE_MAX_MB.");
    expect(note.textContent).not.toContain("remoteMaxMb");
    expect(field("Largest link import").value).toBe("2048");
  });

  it("resets a card to the read's defaults in one write, then offers Undo", async () => {
    stored = { queryTimeoutS: 90, previewRows: 2000 };
    await open();
    expect(buttons(card("Image export"))).not.toContain("Reset to defaults");
    // Each card may offer it: the card's title tells them apart by name.
    const named = (scope: HostElement) => scope.querySelectorAll("[data-unit-slot]").map(button => button.getAttribute("aria-label"));
    expect(named(card("Queries"))).toEqual(["Reset to defaults: Queries"]);
    await press(card("Queries"), "Reset to defaults");
    await settle();
    expect(writes()).toEqual([{ queryTimeoutS: null, previewRows: null, tileBuildMaxMb: null }]);
    expect(field("Query time limit").value).toBe("60");
    expect(field("Rows shown in results").value).toBe("1000");
    expect(buttons(card("Queries"))).toContain("Undo");
    expect(named(card("Queries"))).toEqual(["Undo reset to defaults: Queries"]);
    await press(card("Queries"), "Undo");
    await settle();
    expect(writes()[1]).toEqual({ queryTimeoutS: 90, previewRows: 2000 });
    expect(field("Query time limit").value).toBe("90");
  });

  it("shows each count beside its limit, the same with no limit set", async () => {
    stored = { mapsLimit: 20 };
    await open();
    expect(field("Maps on this instance").value).toBe("20");
    expect(row("Maps on this instance").textContent).toBe("Maps on this instanceZero means no limit.12 now");
    expect(field("Projects on this instance").value).toBe("0");
    expect(row("Projects on this instance").textContent).toContain("3 now");
    expect(row("People on this instance").textContent).toContain("1,250 now");
  });

  it("keeps a limit as the other numbers are, allows zero, and takes the count from the write's response", async () => {
    await open();
    await type("Maps on this instance", "2");
    expect(writes()).toEqual([]);
    expect(row("Maps on this instance").textContent).toContain("12 now");
    counts = { ...counts, maps: 13 };
    await leave("Maps on this instance");
    await settle();
    expect(writes()).toEqual([{ mapsLimit: 2 }]);
    expect(saved("Maps on this instance")).toEqual(["Saved"]);
    // Set below the count, the row still shows both.
    expect(field("Maps on this instance").value).toBe("2");
    expect(row("Maps on this instance").textContent).toContain("13 now");
    await type("Maps on this instance", "0");
    await leave("Maps on this instance");
    await settle();
    expect(writes()[1]).toEqual({ mapsLimit: 0 });
    expect(row("Maps on this instance").textContent).not.toContain("Enter a number");
    await type("People on this instance", "-1");
    await leave("People on this instance");
    await settle();
    expect(writes()).toHaveLength(2);
    expect(row("People on this instance").textContent).toContain("Enter a number from 0 to");
  });

  it("draws a limit a variable pins locked, with its count beside it", async () => {
    pinned = { projectsLimit: 5 };
    await open();
    expect(field("Projects on this instance").disabled).toBe(true);
    expect(field("Projects on this instance").value).toBe("5");
    expect(row("Projects on this instance").textContent).toContain("Set in the server's environment by DEZFIL_PROJECTS_LIMIT.");
    expect(row("Projects on this instance").textContent).toContain("3 now");
  });

  it("offers the longest token lifetime as the read offers it, kept as it is chosen", async () => {
    await open();
    expect(select("Longest token lifetime").querySelectorAll("option").map(option => [option.getAttribute("value"), option.textContent]))
      .toEqual([["none", "No limit"], ["30d", "30 days"], ["90d", "90 days"], ["1y", "1 year"]]);
    expect(chosen("Longest token lifetime")).toBe("none");
    expect(row("Longest token lifetime").textContent).not.toContain("keep their own expiry");
    await choose("Longest token lifetime", "90d");
    await settle();
    expect(writes()).toEqual([{ tokenLifetimeMax: "90d" }]);
    expect(saved("Longest token lifetime")).toEqual(["Saved"]);
    expect(row("Longest token lifetime").textContent).toContain("Tokens made earlier keep their own expiry.");
  });

  it("draws a token lifetime a variable pins locked, in its words", async () => {
    pinned = { tokenLifetimeMax: "30d" };
    await open();
    expect(container.querySelectorAll("select").filter(element => element.getAttribute("aria-label") === "Longest token lifetime")).toEqual([]);
    expect(field("Longest token lifetime").disabled).toBe(true);
    expect(field("Longest token lifetime").value).toBe("30 days");
    expect(row("Longest token lifetime").textContent).toContain("Set in the server's environment by DEZFIL_TOKEN_LIFETIME_MAX.");
  });

  it("draws a failed read as the error note with Try again", async () => {
    failRead = true;
    await open();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("Settings could not be read.");
    expect(container.querySelectorAll("input")).toEqual([]);
    failRead = false;
    await press(container, "Try again");
    await settle();
    expect(field("Query time limit").value).toBe("60");
  });
});
