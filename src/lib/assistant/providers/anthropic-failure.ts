import Anthropic from "@anthropic-ai/sdk";

/**
 * What the provider said, without where it was asked. The SDK's own message
 * names the host a connection failed to reach and the path a request went to.
 * On an instance behind a gateway those are the operator's, sometimes with an
 * account in the path, and this text reaches whoever asked the question. So a
 * failure is told by the provider's body, and one without a body by the SDK's
 * words up to the brackets it adds.
 */
export function anthropicWords(error: InstanceType<typeof Anthropic.APIError>): string {
  if (error instanceof Anthropic.APIConnectionTimeoutError) return "Request timed out.";
  if (error instanceof Anthropic.APIConnectionError) return "Connection error.";
  const body = error.error as { message?: unknown } | undefined;
  if (!body) return error.message.replace(/ \((?:request_id: [^\s,)]+, )?path: [^\n]*\)$/, "");
  const said = typeof body.message === "string" && body.message ? body.message : JSON.stringify(body.message || body);
  return error.status ? `${error.status} ${said}` : said;
}
