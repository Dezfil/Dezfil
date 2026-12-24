/** Said only of a connection that checks: without the check a sign-in may
 * have been sent, whatever the server's error says. */
export const CERTIFICATE_FAILURE =
  "The server's certificate is not one a trusted authority issued for this host, so no user name or password was sent. " +
  "Check the host. If you trust this server and the network between, you can turn the certificate check off.";
