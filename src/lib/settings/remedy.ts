import { externalSignIn } from "@/lib/auth/external-sign-in/config";
import { settingDefinition } from "./catalogue";
import type { NumericSettingKey } from "./numeric";
import { lockedEnvironment } from "./resolver";
import type { ServiceAddressKey } from "./types";

/** Advice for a person who runs this server, or what takes its place where
 * an outside service signs people in: there even an admin may have no hand
 * on the server, so a variable or a restart is no help. */
export function serverAdvice(own: string, outside = "ask whoever runs this server"): string {
  return externalSignIn().enabled ? outside : own;
}

/** What a person can do about a limit without anyone's help, where the
 * refusal does not say it to everybody. */
const FIRST: Partial<Record<NumericSettingKey | ServiceAddressKey, string>> = {
  mapsLimit: "Delete one you no longer need. ",
  projectsLimit: "Delete one you no longer need. ",
  peopleLimit: "Deactivate an account that is no longer needed and delete it. ",
  uploadMaxMb: "Use a smaller file. ",
  remoteMaxMb: "Use a smaller file. ",
  remoteTimeoutS: "Try again later, or use a smaller file. ",
  dataProcessingTimeoutS: "Try it with less data. ",
};

/** Who can do it: an admin while the setting is theirs; while a variable
 * locks it, the variable and a restart. */
function whoCan(key: NumericSettingKey | ServiceAddressKey, what: string): string {
  const variable = lockedEnvironment(settingDefinition(key));
  return variable
    ? serverAdvice(`Change ${variable} and restart to ${what}.`, `Whoever runs this server can ${what}.`)
    : `An admin can ${what}.`;
}

/** A remedy that remains true for API-only administration and deployment
 * locks: the setting while an admin may change it; while a variable locks
 * it, the variable and a restart. Where an outside service signs people in,
 * what they can do themselves comes first, and no variable is named. */
export function settingRemedy(key: NumericSettingKey | ServiceAddressKey): string {
  const definition = settingDefinition(key);
  if (!definition.editable) throw new Error(`Not an editable setting: ${key}`);
  return serverAdvice("", FIRST[key] ?? "") + whoCan(key, `change "${definition.label}"`);
}

/** The outside services a server starts without, by the names their cards
 * have in Settings: what a person looks for there. */
const SERVICE_CARDS = { geocoderUrl: "Address finder", isochroneUrl: "Travel time" } as const;

/** What stands in the place of a service that has no address yet. */
export function notSetUp(key: keyof typeof SERVICE_CARDS): string {
  return `Not set up on this server. ${whoCan(key, `set “${SERVICE_CARDS[key]}”`)}`;
}
