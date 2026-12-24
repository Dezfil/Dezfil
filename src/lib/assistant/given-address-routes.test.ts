import { beforeEach, describe, expect, it, vi } from "vitest";

const net = vi.hoisted(() => ({ inspect: vi.fn(), open: vi.fn(), connect: vi.fn() }));
vi.mock("@/lib/net/inspect-style", () => ({ inspectStyle: net.inspect }));
vi.mock("@/lib/net/remote-fetch", async (original) => ({ ...await original<typeof import("@/lib/net/remote-fetch")>(), openRemote: net.open }));
vi.mock("@/lib/postgis/access", async (original) => ({ ...await original<typeof import("@/lib/postgis/access")>(), testConnection: net.connect }));
vi.mock("@/lib/net/egress", async (original) => ({ ...await original<typeof import("@/lib/net/egress")>(), resolveAllowed: async () => ["192.0.2.1"] }));
import { POST as inspectStyleRoute } from "@/app/api/basemap/inspect/route";
import { POST as createConnectionRoute } from "@/app/api/connections/postgis/route";
import { POST as importRoute } from "@/app/api/imports/url/route";
import { resolveCustomBasemapWrite } from "@/lib/basemap-custom";
import { admitStyleInput } from "@/lib/basemap-library";
import { admitServiceAddresses } from "@/lib/settings/address-admission";
import { testAccountRequest } from "@/lib/test-support/accounts";
import { buildTools } from "@/lib/tools/tools";
import { prepareConfirmation } from "./confirmation";

/**
 * The card and the operation read one text: whatever an operation would
 * contact is what its card showed, and a text the card cannot show is one
 * the operation is never asked to run. Each operation is read through its
 * own code, so a change to how it reads an address is caught here.
 */

const REQUEST = "http://localhost/api";
const post = (body: unknown) => testAccountRequest(new Request(REQUEST, { method: "POST", body: JSON.stringify(body) }));
/** The address the outbound client was handed, unless it is one no client can call. */
const lastCalled = (spy: ReturnType<typeof vi.fn>): string | null => {
  const url = spy.mock.calls.at(-1)?.[0] as string | undefined;
  return url !== undefined && URL.canParse(url) ? url : null;
};

/** What each operation contacts for a text, or null when it refuses it. */
const WEB: [name: string, args: (text: string) => Record<string, unknown>, contacted: (text: string) => Promise<string | null>][] = [
  ["inspect_basemap_style", (url) => ({ url }), async (url) => { await inspectStyleRoute(post({ url })); return lastCalled(net.inspect); }],
  ["update_map", (url) => ({ id: "m1", customBasemap: { url } }), async (url) => { await resolveCustomBasemapWrite({ url }).catch(() => null); return lastCalled(net.inspect); }],
  ["add_basemap_style", (url) => ({ name: "Harbour", url }), async (url) => { try { return admitStyleInput({ name: "Harbour", url }).url; } catch { return null; } }],
  ["import_table_from_url", (url) => ({ url }), async (url) => { await importRoute(post({ url })); return lastCalled(net.open); }],
];

/** Everything a trim takes off, and some of what it does not. */
const TRIMMED = "\t\n\v\f\r \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff";
const KEPT = "\u0000\u001f\u0085\u180e\u200b\u200d\u2060";
const spelled = (character: string) => `U+${character.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}`;
const around = (address: string): [what: string, text: string][] => [
  ["nothing", address],
  ...[...TRIMMED, ...KEPT].flatMap((character): [string, string][] => [
    [`${spelled(character)} before`, character + address], [`${spelled(character)} after`, address + character],
  ]),
];

async function card(name: string, args: Record<string, unknown>) {
  const tool = buildTools().find((candidate) => candidate.name === name)!;
  const fetchImpl = (async () => Response.json({ id: "m1", name: "Harbour plan" })) as typeof fetch;
  try { return (await prepareConfirmation(tool, { id: "call", name, args }, { baseUrl: "http://localhost", fetchImpl }))!.words; }
  catch { return null; }
}

beforeEach(() => {
  net.inspect.mockReset().mockResolvedValue({ verdict: "unreachable", detail: "" });
  net.open.mockReset().mockRejectedValue(new Error("not sent"));
  net.connect.mockReset().mockRejectedValue(new Error("not sent"));
});

describe("the card shows what the operation contacts", () => {
  it.each(WEB)("%s, with a space or a hidden character around the address", async (name, args, contacted) => {
    let shown = 0;
    for (const [what, text] of around("https://tiles.example.org/s.csv?key=1")) {
      net.inspect.mockClear(); net.open.mockClear();
      const words = await card(name, args(text));
      const address = await contacted(text);
      if (address !== null) expect(words?.target ?? "nothing: it was refused", `${what}: contacted ${JSON.stringify(address)}`).toContain(new URL(address).href);
      if (words) shown += 1;
    }
    expect(shown, "the plain address and the spaces around it are shown").toBeGreaterThanOrEqual(1 + 2 * TRIMMED.length);
  });

  it("create_postgis_connection, with a space or a hidden character around the host", async () => {
    for (const [what, host] of around("db.example.org")) {
      net.connect.mockClear();
      const args = { name: "City", host, database: "gis", username: "reader", password: "not-shown" };
      const words = await card("create_postgis_connection", args);
      await createConnectionRoute(post(args));
      const target = net.connect.mock.calls[0]?.[0] as { host: string } | undefined;
      if (target) expect(words?.target ?? "nothing: it was refused", what).toContain(`@${target.host === "db.example.org" ? target.host : encodeURIComponent(target.host)}:5432/gis`);
    }
  });

  it("update_instance_settings, with a space or a hidden character around a service's address", async () => {
    for (const [what, geocoderUrl] of around("https://finder.example.org/search?key=not-shown")) {
      const words = await card("update_instance_settings", { geocoderUrl });
      const kept = (await admitServiceAddresses({ geocoderUrl })).checked.get("geocoderUrl");
      if (kept) expect(words?.consequence ?? "nothing: it was refused", what).toContain(new URL(kept).origin);
      expect(JSON.stringify(words)).not.toContain("not-shown");
    }
  });
});
