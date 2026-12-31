/**
 * Why an address gave no answer, for the person who typed it: what is known
 * from the code the transport gave, and what helps. The host is named and
 * nothing else of the address, which may carry a key.
 */
export function unreachedWords(host: string, code: string | null): string {
  switch (code) {
    case "ENOTFOUND":
    case "ENODATA":
      return `No server was found at ${host}. Check the address.`;
    case "EAI_AGAIN":
      return `${host} could not be looked up just now. Try again in a moment.`;
    case "ECONNREFUSED":
      return `${host} refused the connection. Check the address.`;
    case "ECONNRESET":
    case "EPIPE":
      return `${host} closed the connection before it answered. Try again later.`;
    case "ETIMEDOUT":
    case "EHOSTUNREACH":
    case "ENETUNREACH":
      return `${host} did not answer. Check the address, or try again later.`;
    default:
      return code && /CERT|SIGNATURE/.test(code)
        ? `${host} has a certificate that this server does not accept.`
        : `${host} could not be reached${code ? ` (${code})` : ""}.`;
  }
}
