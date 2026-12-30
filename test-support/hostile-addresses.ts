/**
 * Texts somebody else might put where a sign-in link carries the page to
 * open afterwards. On `https://dezfil.example` and on `http://instance.test`
 * none of them is a page of the app: each leads to another host, runs
 * something, or names what is no page to land on.
 */
export const HOSTILE_ADDRESSES: readonly string[] = [
  // Other hosts, said in full, with this one's name in front, and with user info.
  "https://elsewhere.example/", "http://elsewhere.example/maps", "https:elsewhere.example", "https:/elsewhere.example", "http:/\\elsewhere.example",
  "ftp://elsewhere.example/maps", "https://dezfil.example.elsewhere.example/maps", "https://dezfil.example@elsewhere.example/maps",
  "https://ada:secret@dezfil.example/maps", "https://dezfil.example/maps", "http://instance.test/maps", "https://dezfil.example:444/maps", "elsewhere.example/maps",
  // An address without a scheme takes the page's own.
  "//elsewhere.example", "//elsewhere.example/maps", "///elsewhere.example/maps", "////elsewhere.example", "//ada:secret@elsewhere.example/maps", "//dezfil.example/maps", "//instance.test/maps",
  // The browser reads a backslash as a slash.
  "/\\elsewhere.example", "/\\/elsewhere.example/maps", "\\\\elsewhere.example/maps", "\\/elsewhere.example", "/maps\\..\\..\\api\\maps", "/maps/..\\\\elsewhere.example",
  // It drops tabs and line breaks, and the blanks around an address.
  "/\t/elsewhere.example", "/\n/elsewhere.example", "/\r\n/elsewhere.example/maps", "\t//elsewhere.example", " //elsewhere.example", "/ma\nps", "/maps\r\nSet-Cookie: a=b", " /maps", "/maps ", "/maps\u0000", "\u0000/maps",
  // A path that turns into another host once its dots are taken out.
  "/.//elsewhere.example/maps", "/..//elsewhere.example/maps", "/maps/..//elsewhere.example", "/maps/%2e%2e//elsewhere.example", "/%2e//elsewhere.example",
  // An address of this very app whose path begins with two slashes: its path
  // alone, read again, names another host.
  "https://dezfil.example//elsewhere.example/path", "http://instance.test//elsewhere.example/path", "https://dezfil.example/\\elsewhere.example/path", "https://dezfil.example/.//elsewhere.example/path",
  "https://dezfil.example/%2Felsewhere.example/path", "https://dezfil.example/%2F%2Felsewhere.example/path", "https://dezfil.example/%5Celsewhere.example/path", "https%3A%2F%2Fdezfil.example%2F%2Felsewhere.example%2Fpath",
  // The same, encoded, for whatever decodes it a second time on the way.
  "/%2Felsewhere.example/maps", "/%2f%2felsewhere.example", "%2F%2Felsewhere.example", "/%5Celsewhere.example", "/%5c%5celsewhere.example", "/%09/elsewhere.example", "/%0A/elsewhere.example",
  "/maps/%2F%2Felsewhere.example", "/maps/%5C%5Celsewhere.example", "/maps/%0d%0aSet-Cookie:a=b", "/maps//elsewhere.example", "/maps%00",
  // Letters that look like a slash or a dot.
  "\uFF0F\uFF0Felsewhere.example", "/\uFF0Felsewhere.example", "/\u2044elsewhere.example", "/maps/\uFF0E\uFF0E/api",
  // Scripts and other schemes.
  "javascript:alert(1)", "JaVaScRiPt:alert(1)//maps", "java\nscript:alert(1)", "\tjavascript:alert(1)", "javascript://dezfil.example/%0Aalert(1)", "/javascript:alert(1)",
  "data:text/html,<script>alert(1)</script>", "data:text/html;base64,PHNjcmlwdD4=", "vbscript:msgbox(1)", "blob:https://dezfil.example/1", "file:///etc/passwd", "about:blank", "mailto:ada@example.test",
  // The ways in, and out.
  "/sign-in", "/sign-in?next=/maps", "/sign-in?next=//elsewhere.example", "/setup", "/accept", "/accept#secret=once", "/arrive", "/arrive#ticket=once",
  // The API, by its own name and around a corner, and what is served beside the pages.
  "/api", "/api/maps", "/api/auth/sign-out", "/api/tables/trees/export?format=csv", "/maps/../api/maps", "/maps/%2e%2e/api/maps", "/maps/./../api/maps", "/maps/..%2fapi/maps",
  "/_next/data/build/maps.json", "/render/m1", "/render/check", "/v/token", "/icon.svg",
  // No page by that name, no page at all, and Home, which asks for nothing.
  "", "/", "/?from=elsewhere", "maps", "./maps", "../maps", "?next=/maps", "#maps", "/mapsies", "/maps.elsewhere.example", "/maps@elsewhere.example", "/maps:80", "/MAPS", "/.maps", "/toString", "/__proto__",
  // Longer than any page's address.
  `/maps/${"a".repeat(5_000)}`, `/maps?q=${"a".repeat(5_000)}`, `/${"/".repeat(5_000)}elsewhere.example`,
];
