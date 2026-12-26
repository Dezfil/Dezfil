import { afterEach, describe, expect, it, vi } from "vitest";
import { generateKeyPairSync } from "node:crypto";
import { linkAddress, operatorPage, unusableLinks, workspaceLinks } from "./operator-links";
import { readDeploymentSetting } from "./settings/deployment-read";
import { settingDefinition } from "./settings/catalogue";

const modeKey = Symbol.for("dezfil.external-sign-in");
const forgetMode = () => { delete (process as unknown as Record<symbol, unknown>)[modeKey]; };
afterEach(() => { vi.unstubAllEnvs(); forgetMode(); });

describe("an address a link may carry", () => {
  it.each([
    ["https://example.org", "https://example.org/"],
    [" https://example.org/imprint?lang=en#report ", "https://example.org/imprint?lang=en#report"],
    ["http://localhost:4321/imprint", "http://localhost:4321/imprint"],
    ["http://127.0.0.1/help", "http://127.0.0.1/help"],
    ["http://[::1]:8080/", "http://[::1]:8080/"],
  ])("takes %j", (raw, href) => { expect(linkAddress(raw)).toBe(href); });

  it.each([undefined, "", "   ", "example.org/imprint", "/imprint", "http://example.org", "http://localhost.example.org", "http://10.0.0.7/",
    "https://user:word@example.org", "https://user@example.org", "javascript:alert(1)", "data:text/html,hello", "mailto:who@example.org", "ftp://example.org"])(
    "takes no %j", (raw) => { expect(linkAddress(raw)).toBeNull(); });
});

describe("the operator's links", () => {
  it("are none while nothing names them", () => {
    vi.stubEnv("DEZFIL_OPERATOR_URL", undefined); vi.stubEnv("DEZFIL_HELP_URL", undefined);
    expect(operatorPage()).toBeNull();
    expect(workspaceLinks()).toEqual({ help: null, service: null });
    expect(unusableLinks()).toEqual([]);
  });

  it("are what the variables name, read on each use", () => {
    vi.stubEnv("DEZFIL_OPERATOR_URL", "https://maps.example.org/imprint"); vi.stubEnv("DEZFIL_HELP_URL", "https://maps.example.org/help");
    expect(operatorPage()).toBe("https://maps.example.org/imprint");
    expect(workspaceLinks()).toEqual({ help: "https://maps.example.org/help", service: null });
  });

  it("lead to the sign-in service's front page, never to its sign-in address", () => {
    vi.stubEnv("DEZFIL_HELP_URL", undefined);
    const key = generateKeyPairSync("ed25519").publicKey.export({ format: "jwk" }).x!;
    vi.stubEnv("DEZFIL_EXTERNAL_SIGN_IN_KEYS", key); vi.stubEnv("DEZFIL_EXTERNAL_SIGN_IN_AUDIENCE", "maps");
    vi.stubEnv("DEZFIL_EXTERNAL_SIGN_IN_URL", "https://door.example/entry/maps?app=one"); forgetMode();
    expect(workspaceLinks()).toEqual({ help: null, service: "https://door.example/" });
  });

  it("are told by name at the start when no link may carry them, and never by value", () => {
    vi.stubEnv("DEZFIL_OPERATOR_URL", "http://example.org/imprint"); vi.stubEnv("DEZFIL_HELP_URL", "https://example.org/help"); vi.stubEnv("DEZFIL_PAUSE_LINK", "status.example.org");
    expect(operatorPage()).toBeNull();
    expect(unusableLinks()).toEqual(["DEZFIL_OPERATOR_URL", "DEZFIL_PAUSE_LINK"]);
  });

  it.each(["operatorUrl", "helpUrl", "pauseLink"])("are reported to an admin as they are used: %s", (key) => {
    const definition = settingDefinition(key), name = definition.environment!;
    const read = (raw: string | undefined) => { vi.stubEnv(name, raw); return readDeploymentSetting(definition); };
    expect(read(undefined)).toMatchObject({ value: null, source: "default", locked: false, invalidOverride: false });
    expect(read("https://example.org/a")).toMatchObject({ value: "https://example.org/a", source: "environment", locked: true, invalidOverride: false });
    expect(read("http://example.org/a")).toMatchObject({ value: null, source: "default", locked: true, invalidOverride: true });
  });
});
