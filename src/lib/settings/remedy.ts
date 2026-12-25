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
  peopleLimit: "Delete an account that is no longer needed. ",
  uploadMaxMb: "Use a smaller file. ",
  remoteMaxMb: "Use a smaller file. ",
  remoteTimeoutS: "Try again later, or use a smaller file. ",
  dataProcessingTimeoutS: "Try it with less data. ",
};

/** A remedy that remains true for API-only administration and deployment
 * locks: the setting while an admin may change it; while a variable locks
 * it, the variable and a restart. Where an outside service signs people in,
 * what they can do themselves comes first, and no variable is named. */
export function settingRemedy(key: NumericSettingKey | ServiceAddressKey): string {
  const definition = settingDefinition(key);
  if (!definition.editable) throw new Error(`Not an editable setting: ${key}`);
  const variable = lockedEnvironment(definition);
  const change = variable
    ? serverAdvice(`Change ${variable} and restart to change "${definition.label}".`,
      `Whoever runs this server can change "${definition.label}".`)
    : `An admin can change "${definition.label}".`;
  return serverAdvice("", FIRST[key] ?? "") + change;
}
