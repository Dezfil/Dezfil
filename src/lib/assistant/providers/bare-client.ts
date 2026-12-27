/**
 * The client a person's own key rides. Both SDKs take a destination,
 * organization, project, alternate authentication and extra headers from the
 * environment when the constructor leaves them out, which is how the instance
 * key reaches the destination its operator chose. None of that may touch a
 * person's key: the options here name the provider's public address and that
 * key, and empty everything else the SDK would otherwise read.
 */

export type KeyPayer = "own" | "instance";

export const ANTHROPIC_PUBLIC_ADDRESS = "https://api.anthropic.com";
export const OPENAI_PUBLIC_ADDRESS = "https://api.openai.com/v1";

/** The names of the headers the environment asks the SDK to add. */
function headerNames(headers: string | undefined): string[] {
  return (headers ?? "").split("\n").flatMap((line) => {
    const colon = line.indexOf(":");
    return colon > 0 ? [line.slice(0, colon).trim()] : [];
  });
}

/** Each of those headers, cancelled. The SDK reads the variable itself, so what
 * it would add has to be named to be removed. `null` removes the header whoever
 * sets it. With Anthropic's client `undefined` takes away the environment's
 * value alone and leaves the SDK's own, such as the API version every request
 * needs; OpenAI's client would keep the environment's. */
function cancelled<Value extends null | undefined>(headers: string | undefined, value: Value): Record<string, Value> {
  return Object.fromEntries(headerNames(headers).map((name) => [name, value]));
}

export function bareAnthropicOptions(apiKey: string, env: Record<string, string | undefined> = process.env) {
  return {
    apiKey,
    authToken: null,
    webhookKey: null,
    baseURL: ANTHROPIC_PUBLIC_ADDRESS,
    // The key goes out once, in its own header, and is restated last, so a
    // variable that names either header cannot replace it.
    defaultHeaders: { ...cancelled(env.ANTHROPIC_CUSTOM_HEADERS, undefined), authorization: null, "x-api-key": apiKey },
    // A redirect would carry the key's header to wherever it points.
    fetchOptions: { redirect: "error" as const },
    logLevel: "off" as const,
    // The server's own tracing would add its headers to the request and, where
    // the operator records content, keep the person's words.
    openTelemetry: false as const,
  };
}

/**
 * The instance's key, in the headers a gateway in front of the provider reads.
 * Left alone, the SDK puts the key in `Authorization` and drops
 * `ANTHROPIC_AUTH_TOKEN`; a gateway set up for `X-Api-Key`, with or without a
 * token of its own beside it, would then refuse every turn. The provider takes
 * the key in either header. A header the operator names in
 * `ANTHROPIC_CUSTOM_HEADERS` is theirs and stays as they wrote it.
 */
export function instanceAnthropicOptions(apiKey: string, env: Record<string, string | undefined> = process.env) {
  const named = new Set(headerNames(env.ANTHROPIC_CUSTOM_HEADERS).map((name) => name.toLowerCase()));
  const token = env.ANTHROPIC_AUTH_TOKEN?.trim();
  const headers = { "x-api-key": apiKey, authorization: token ? `Bearer ${token}` : null };
  return { apiKey, defaultHeaders: Object.fromEntries(Object.entries(headers).filter(([name]) => !named.has(name))) };
}

export function bareOpenAIOptions(apiKey: string, env: Record<string, string | undefined> = process.env) {
  return {
    apiKey,
    adminAPIKey: null,
    organization: null,
    project: null,
    webhookSecret: null,
    baseURL: OPENAI_PUBLIC_ADDRESS,
    defaultHeaders: { ...cancelled(env.OPENAI_CUSTOM_HEADERS, null), authorization: `Bearer ${apiKey}` },
    fetchOptions: { redirect: "error" as const },
    logLevel: "off" as const,
  };
}
