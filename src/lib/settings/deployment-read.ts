import { existsSync } from "node:fs";
import path from "node:path";
import { dataDir } from "@/lib/config";
import { sessionCookieName } from "@/lib/auth/session-cookie";
import { builtInHost } from "@/lib/built-in-basemaps";
import { assistantAvailability, allowedModels, DEFAULT_MODELS } from "@/lib/assistant/config";
import { readModelCatalogue } from "@/lib/assistant/model-catalogue";
import { defaultOfferMode } from "@/lib/assistant/offer";
import { discloseAddress, isWebAddress, refusesUserInformation, variableMayNameFolder } from "./disclosure";
import { linkAddress } from "@/lib/operator-links";
import { settingEnvironment } from "./resolver";
import type { SettingDefinition } from "./types";

const offWord = (raw: string) => ["0", "false", "off"].includes(raw.trim().toLowerCase());

/** Inspect configuration only. In particular, never call the key accessor or a provider. */
export function readDeploymentSetting(definition: SettingDefinition) {
  const raw = settingEnvironment(definition);
  const modelList = definition.key === "aiModelsAnthropic" || definition.key === "aiModelsOpenai";
  const locked = modelList ? raw !== undefined : raw !== undefined && raw !== "";
  let value: unknown = locked ? raw : definition.defaultValue;
  let invalidOverride = false;
  // Whether the default stands in for a value the server cannot use.
  let defaultApplies = true;
  if (definition.key === "externalSignInKeys") {
    value = { count: raw?.split(",").filter(item => item.trim()).length ?? 0 };
  } else if (definition.secret) {
    value = definition.key === "secretKey"
      ? { status: locked ? "environment" : existsSync(path.join(dataDir(), "secret.key")) ? "data-directory" : "not-yet-present" }
      : { set: locked };
  } else if (definition.key === "builtInBasemapsUrl") {
    // A value no style can be loaded from shows no part of itself, its host
    // included: it may hold a password. The default host never stands in for
    // it, so the value in effect is still the environment's.
    const host = builtInHost();
    invalidOverride = host.state === "unusable";
    defaultApplies = false;
    value = host.base === null ? { set: true, unreadable: true } : discloseAddress(host.base);
  } else if (definition.kind === "address") {
    // A folder the variable names is said to be one, never where it is.
    value = locked && variableMayNameFolder(definition) && !isWebAddress(raw!) ? { set: true, folder: true }
      : typeof value === "string" || value === null ? discloseAddress(value, refusesUserInformation(definition)) : value;
  } else if (definition.key === "dataDir") value = dataDir();
  else if (definition.key === "sessionCookie") value = sessionCookieName();
  else if (definition.key === "assistantAutoCheck") value = !locked || !offWord(raw!);
  else if (definition.key === "pausePublicAccess") value = locked && !offWord(raw!);
  else if (definition.key === "objectStoreCredentials") value = ["1", "true", "yes"].includes(raw?.toLowerCase() ?? "");
  else if (["operatorUrl", "helpUrl", "pauseLink"].includes(definition.key)) {
    value = linkAddress(raw);
    invalidOverride = locked && value === null;
  } else if (definition.key === "assistantOffer") {
    value = defaultOfferMode();
    invalidOverride = locked && raw !== "full" && raw !== "subset";
  } else if (definition.key === "aiProvider" || definition.key === "aiModel") {
    const assistant = assistantAvailability();
    value = assistant.enabled ? definition.key === "aiProvider" ? assistant.provider : assistant.model : null;
    invalidOverride = locked && !assistant.enabled;
  } else if (modelList) {
    const provider = definition.key === "aiModelsAnthropic" ? "anthropic" : "openai";
    const model = settingEnvironment({ ...definition, environment: "DEZFIL_AI_MODEL" }) ?? DEFAULT_MODELS[provider];
    value = allowedModels(process.env, provider, model, readModelCatalogue().models);
  } else if (definition.kind === "list") value = raw?.split(definition.key === "trustedProxies" ? /[\s,]+/ : /,/).map(item => item.trim()).filter(Boolean) ?? [];
  return { value, source: locked && !(invalidOverride && defaultApplies) ? "environment" as const : "default" as const,
    locked, invalidOverride, storedValue: null };
}
