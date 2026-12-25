import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { forgetSignInMode, outsideSignIn } from "../../../test-support/outside-sign-in";
import { trustedMemoryRefusal } from "@/lib/trusted-operation";
import { renderBytesExceeded } from "@/lib/query/render-budget";
import { boundedEvaluation } from "@/lib/query/bounded";
import { testAccountScope } from "@/lib/test-support/accounts";
import { executeTool } from "@/lib/tools/execute";
import { buildTools } from "@/lib/tools/tools";
import { settingRemedy } from "./remedy";

afterEach(forgetSignInMode);
it.each([undefined, ""])("offers an admin change with an absent or empty variable (%s)", value => {
  vi.stubEnv("DEZFIL_QUERY_TIMEOUT_S", value);
  expect(settingRemedy("queryTimeoutS")).toBe('An admin can change "Query time limit".');
});
it.each(["5", "invalid-private-text"])("reports the lock even when the override is rejected (%s)", value => {
  vi.stubEnv("DEZFIL_QUERY_TIMEOUT_S", value);
  expect(settingRemedy("queryTimeoutS")).toBe('Change DEZFIL_QUERY_TIMEOUT_S and restart to change "Query time limit".');
  expect(settingRemedy("queryTimeoutS")).not.toContain(value);
});

/** A query the engine ended for want of memory. */
async function queryOutOfMemory(): Promise<string> {
  const refused = await boundedEvaluation(async () => { throw new Error("Out of Memory Error: could not allocate block"); },
    { scope: testAccountScope() }).catch((error: unknown) => error);
  expect(refused).toMatchObject({ code: "query_memory_exceeded", status: 400 });
  return (refused as Error).message;
}

/** A tool's file over the limit. */
async function attachmentTooLarge(name: string): Promise<string> {
  vi.stubEnv("DEZFIL_TOOL_ATTACHMENT_MAX_MB", "1");
  const large = (async () => new Response("", { headers: { "content-disposition": 'attachment; filename="big"', "content-length": "4194304" } })) as typeof fetch;
  const { body } = await executeTool(buildTools().find(tool => tool.name === name)!, { id: "l1", format: "csv" }, "http://localhost:3000", large);
  return (body as { error: { message: string } }).error.message;
}

describe("advice at a limit that only the environment sets", () => {
  const limits: { what: string; message: () => string | Promise<string>; own: string; outside: string }[] = [
    { what: "a query's memory", message: queryOutOfMemory,
      own: "Narrow it down, or raise DEZFIL_QUERY_MEMORY_MB.", outside: "Narrow it down, or ask whoever runs this server." },
    { what: "an import's memory", message: () => trustedMemoryRefusal("Import", "memory", 3072).message,
      own: "Reduce the work, or raise DEZFIL_TRUSTED_MEMORY_MB and restart.", outside: "Reduce the work, or ask whoever runs this server." },
    { what: "a layer's bytes", message: () => renderBytesExceeded(10).message,
      own: "Filter or aggregate it, or raise DEZFIL_RENDER_CAP_BYTES and restart.", outside: "Filter or aggregate it, or ask whoever runs this server." },
    { what: "a tool's file", message: () => attachmentTooLarge("export_layer_data"),
      own: "Narrow the export (filter the layer), or raise DEZFIL_TOOL_ATTACHMENT_MAX_MB.",
      outside: "Narrow the export (filter the layer), or ask whoever runs this server." },
  ];
  it.each(limits)("names the variable to a person who runs the server: $what", async ({ message, own }) => {
    expect((await message()).endsWith(own)).toBe(true);
  });
  it.each(limits)("names none to a person who signs in through an outside service: $what", async ({ message, outside }) => {
    outsideSignIn();
    const said = await message();
    expect(said.endsWith(outside), said).toBe(true);
    expect(said).not.toMatch(/DEZFIL_|restart/);
  });
});

describe("a setting's remedy where an outside service signs people in", () => {
  it("names who can change a locked setting, and neither its variable nor a restart", () => {
    outsideSignIn();
    vi.stubEnv("DEZFIL_QUERY_TIMEOUT_S", "5");
    expect(settingRemedy("queryTimeoutS")).toBe('Whoever runs this server can change "Query time limit".');
  });
  it.each([
    ["uploadMaxMb", "DEZFIL_UPLOAD_MAX_MB", 'Use a smaller file. Whoever runs this server can change "Largest upload".'],
    ["remoteMaxMb", "DEZFIL_REMOTE_MAX_MB", 'Use a smaller file. Whoever runs this server can change "Largest link import".'],
    ["remoteTimeoutS", "DEZFIL_REMOTE_TIMEOUT_S", 'Try again later, or use a smaller file. Whoever runs this server can change "Link import time limit".'],
    ["dataProcessingTimeoutS", "DEZFIL_DATA_PROCESSING_TIMEOUT_S", 'Try it with less data. Whoever runs this server can change "Data processing time limit".'],
  ] as const)("says first what the person can do about %s, and nothing new without the service", (key, variable, outside) => {
    vi.stubEnv(variable, "60");
    expect(settingRemedy(key)).toMatch(new RegExp(`^Change ${variable} and restart to change "[^"]+"\\.$`));
    outsideSignIn();
    expect(settingRemedy(key)).toBe(outside);
  });
  it("still leaves an open setting to an admin", () => {
    outsideSignIn();
    expect(settingRemedy("queryTimeoutS")).toBe('An admin can change "Query time limit".');
  });
});

it("asks nobody to raise a variable without asking first who runs the server", () => {
  const lines = (readdirSync("src/lib", { recursive: true }) as string[])
    .filter(file => file.endsWith(".ts") && !file.endsWith(".test.ts"))
    .flatMap(file => readFileSync(path.join("src/lib", file), "utf8").split("\n").map(line => `${file}: ${line.trim()}`))
    // The API's description is written once, for every instance.
    .filter(line => /\braise DEZFIL_|\d× DEZFIL_/i.test(line) && !/^api\/(openapi|error-catalogue)/.test(line));
  expect(lines.length).toBeGreaterThan(5);
  expect(lines.filter(line => !line.includes("serverAdvice("))).toEqual([]);
});
