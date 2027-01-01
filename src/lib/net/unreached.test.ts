import { expect, it } from "vitest";
import { noFileWords, unreachedWords } from "./unreached";

it.each([
  ["ENOTFOUND", "No server was found at tiles.example. Check the address."],
  ["ETIMEDOUT", "tiles.example did not answer. Check the address, or try again later."],
  ["EHOSTUNREACH", "tiles.example did not answer. Check the address, or try again later."],
  ["CERT_HAS_EXPIRED", "tiles.example has a certificate that this server does not accept."],
  ["DEPTH_ZERO_SELF_SIGNED_CERT", "tiles.example has a certificate that this server does not accept."],
  ["UNABLE_TO_VERIFY_LEAF_SIGNATURE", "tiles.example has a certificate that this server does not accept."],
  ["EPROTO", "tiles.example could not be reached (EPROTO)."],
  [null, "tiles.example could not be reached."],
])("says of an address without an answer (%s): %s", (code, words) => {
  expect(unreachedWords("tiles.example", code)).toBe(words);
});

const LINK = "https://data.example/stops.csv";
it.each([
  [404, `There is no file at ${LINK} (HTTP 404). Check the link.`],
  [410, `There is no file at ${LINK} (HTTP 410). Check the link.`],
  [401, `The server does not give out the file at ${LINK} (HTTP 401). It may need a sign-in, or the link may have expired.`],
  [403, `The server does not give out the file at ${LINK} (HTTP 403). It may need a sign-in, or the link may have expired.`],
  [400, `The server did not take the request for ${LINK} (HTTP 400). The link may be incomplete or have expired.`],
  [405, `The server did not take the request for ${LINK} (HTTP 405). The link may be incomplete or have expired.`],
  [301, `The server did not take the request for ${LINK} (HTTP 301). The link may be incomplete or have expired.`],
  [408, `The server answered with an error for ${LINK} (HTTP 408). Try again later.`],
  [425, `The server answered with an error for ${LINK} (HTTP 425). Try again later.`],
  [429, `The server answered with an error for ${LINK} (HTTP 429). Try again later.`],
  [500, `The server answered with an error for ${LINK} (HTTP 500). Try again later.`],
  [503, `The server answered with an error for ${LINK} (HTTP 503). Try again later.`],
])("says of a link that gives no file (%i): %s", (status, words) => {
  expect(noFileWords(status, LINK)).toBe(words);
});
