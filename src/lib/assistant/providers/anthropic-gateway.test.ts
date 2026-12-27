import { afterEach, describe, expect, it, vi } from "vitest";
import Anthropic from "@anthropic-ai/sdk";
import { ProviderError } from "../provider";
import { anthropicEvents, sse } from "../testing/wire";
import { anthropicProvider } from "./anthropic";
import { anthropicWords } from "./anthropic-failure";
import { bareAnthropicOptions } from "./bare-client";

/**
 * An instance whose Anthropic requests go through its operator's gateway: the
 * key and the gateway's own token arrive in the headers it was set up for, and
 * a failure tells the person who asked nothing about where it stands.
 */

const KEY = "sk-instance-key-from-the-server-0000";
const GATEWAY = "https://gateway.operator.test/v1/account-4711/anthropic";
const answered = () => sse(anthropicEvents([{ type: "text", text: "Hello." }]), true);

afterEach(() => vi.unstubAllEnvs());

async function sent(env: Record<string, string>): Promise<{ url: string; headers: Record<string, string> }> {
  for (const [name, value] of Object.entries({ ANTHROPIC_BASE_URL: GATEWAY, ...env })) vi.stubEnv(name, value);
  let seen: { url: string; headers: Record<string, string> } | undefined;
  await anthropicProvider(KEY, "claude-opus-5", async (input, init) => {
    seen = { url: String(input), headers: Object.fromEntries(new Headers(init?.headers)) };
    return answered();
  }).exchange({ system: "", tools: [], history: [] }).send("Hello.");
  return seen!;
}

describe("the instance's key on its way to a gateway", () => {
  it("goes out in X-Api-Key alone", async () => {
    const { url, headers } = await sent({});
    expect(url).toBe(`${GATEWAY}/v1/messages`);
    expect(headers["x-api-key"]).toBe(KEY);
    expect(headers.authorization).toBeUndefined();
  });

  it("goes out beside the gateway's own token", async () => {
    const { headers } = await sent({ ANTHROPIC_AUTH_TOKEN: "gateway-token" });
    expect(headers["x-api-key"]).toBe(KEY);
    expect(headers.authorization).toBe("Bearer gateway-token");
  });

  it("leaves a header the operator names as they wrote it", async () => {
    const { headers } = await sent({ ANTHROPIC_AUTH_TOKEN: "unused", ANTHROPIC_CUSTOM_HEADERS: "Authorization: Basic operator\nX-Tenant: maps" });
    expect(headers.authorization).toBe("Basic operator");
    expect(headers["x-api-key"]).toBe(KEY);
    expect(headers["x-tenant"]).toBe("maps");
    vi.unstubAllEnvs();
    expect((await sent({ ANTHROPIC_CUSTOM_HEADERS: "x-API-key: operator-key" })).headers["x-api-key"]).toBe("operator-key");
  });
});

const page = (status: number, body: string, headers: Record<string, string> = {}) => new Response(body, { status, headers });
const BODY = { type: "error", error: { type: "api_error", message: "Upstream refused" }, request_id: "req_1" };

describe("a failure behind a gateway", () => {
  it.each<[string, () => Response, string]>([
    ["the provider's body", () => Response.json(BODY, { status: 503, headers: { "request-id": "req_1" } }), `(503): 503 ${JSON.stringify(BODY)}`],
    ["the gateway's own message", () => Response.json({ message: "Quota used up" }, { status: 429 }), "(429): 429 Quota used up"],
    ["a page that is not JSON", () => page(502, "Bad gateway (try later)"), "(502): 502 Bad gateway (try later)"],
    ["a page with a request id", () => page(502, "Bad gateway", { "request-id": "req_1" }), "(502): 502 Bad gateway"],
    ["a page with the ids of two servers", () => page(502, "Bad gateway", { "request-id": "gw-1, req_1" }), "(502): 502 Bad gateway"],
    ["no body at all", () => page(500, ""), "(500): 500 status code (no body)"],
    ["an error inside the stream", () => sse([{ type: "error", error: { type: "overloaded_error", message: "Overloaded" } }], true), '(overloaded_error): {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}'],
    ["a connection that fails", () => { throw Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("getaddrinfo ENOTFOUND gateway.operator.test"), { code: "ENOTFOUND" }) }); }, ": Connection error."],
  ])("tells %s, and not the gateway's address", async (_name, respond, words) => {
    vi.stubEnv("ANTHROPIC_BASE_URL", GATEWAY);
    const failure = await anthropicProvider(KEY, "claude-opus-5", async () => respond())
      .exchange({ system: "", tools: [], history: [] }).send("Hello.").then(() => null, (error: unknown) => error as ProviderError);
    expect(failure).toBeInstanceOf(ProviderError);
    expect(failure!.message).toBe(`The Anthropic API request failed${words.startsWith("(") ? " " : ""}${words}`);
    expect(`${failure!.message} ${failure!.detail ?? ""}`).not.toMatch(/gateway\.operator|account-4711/);
  });

  it("tells a request that takes too long, and not where it went", () => {
    const late = new Anthropic.APIConnectionTimeoutError({ message: `Request to ${new URL(GATEWAY).host} timed out after 600 s` });
    expect(anthropicWords(late)).toBe("Request timed out.");
  });

  it("keeps the address out of what stands behind a rejected key", async () => {
    vi.stubEnv("ANTHROPIC_BASE_URL", GATEWAY);
    const failure = await anthropicProvider(KEY, "claude-opus-5", async () => page(401, "no such client"))
      .exchange({ system: "", tools: [], history: [] }).send("Hello.").then(() => null, (error: unknown) => error as ProviderError);
    expect(failure).toMatchObject({ message: "The instance's Anthropic key was rejected. An admin must replace it.", detail: "401 no such client" });
  });
});

describe("a person's own key on such an instance", () => {
  it("names the SDK's own API version where the operator's variable names another", async () => {
    vi.stubEnv("ANTHROPIC_CUSTOM_HEADERS", "anthropic-version: 2023-06-01\nX-Tenant: maps");
    let sent = new Headers();
    await anthropicProvider("sk-own", "claude-opus-5", async (_input, init) => { sent = new Headers(init?.headers); return answered(); }, undefined, "own")
      .exchange({ system: "", tools: [], history: [] }).send("Hello.");
    expect(sent.get("anthropic-version")).toBe("2026-10-21");
    expect(sent.get("x-tenant")).toBeNull();
  });

  it("is kept out of the server's tracing", () => {
    expect(bareAnthropicOptions("sk-own").openTelemetry).toBe(false);
  });
});
