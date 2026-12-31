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

/** What an answer without a file means, for the person who gave the link. The
 * number stays for whoever runs the server there. */
export function noFileWords(status: number, link: string): string {
  if (status === 404 || status === 410) return `There is no file at ${link} (HTTP ${status}). Check the link.`;
  if (status === 401 || status === 403) return `The server does not give out the file at ${link} (HTTP ${status}). It may need a sign-in, or the link may have expired.`;
  return `The server answered with an error for ${link} (HTTP ${status}). Try again later.`;
}
