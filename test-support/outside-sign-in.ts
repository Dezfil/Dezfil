import { generateKeyPairSync } from "node:crypto";
import { vi } from "vitest";

const MODE = Symbol.for("dezfil.external-sign-in");

/** Turns sign-in through an outside service on for one test, as a start with
 * its variables does. */
export function outsideSignIn(): void {
  const key = generateKeyPairSync("ed25519").publicKey.export({ format: "jwk" }).x!;
  vi.stubEnv("DEZFIL_EXTERNAL_SIGN_IN_KEYS", key);
  vi.stubEnv("DEZFIL_EXTERNAL_SIGN_IN_AUDIENCE", "maps");
  vi.stubEnv("DEZFIL_EXTERNAL_SIGN_IN_URL", "https://sign-in.example.test/maps");
  Reflect.deleteProperty(process, MODE);
}

/** Forgets the configuration read, for after each test. */
export function forgetSignInMode(): void {
  vi.unstubAllEnvs();
  Reflect.deleteProperty(process, MODE);
}
