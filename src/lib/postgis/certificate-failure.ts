import { CHANNEL_BINDING } from "./protection-parameters";

const FAILURE =
  "The server's certificate is not one a trusted authority issued for this host, so no user name or password was sent. " +
  "Check the host. If you trust this server and the network between, ";

/** Said only of a connection that checks: without the check a sign-in may
 * have been sent, whatever the server's error says. */
export const CERTIFICATE_FAILURE = `${FAILURE}you can turn the certificate check off.`;

/** The same where the URL keeps the check on: to do with less is the person's
 * own step, in the URL they were given. */
export const CERTIFICATE_FAILURE_LOCKED =
  `${FAILURE}take ${CHANNEL_BINDING} out of the URL. The certificate check can be turned off after that.`;

/** The help for a failed test, by what the URL asked for. */
export function certificateHelp(message: string, leftOut: readonly string[]): string {
  return message === CERTIFICATE_FAILURE && leftOut.includes(CHANNEL_BINDING) ? CERTIFICATE_FAILURE_LOCKED : message;
}
