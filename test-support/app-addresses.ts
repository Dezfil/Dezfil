import path from "node:path";
import { isMetadataRouteFile } from "next/dist/lib/metadata/is-metadata-route";
import { normalizeMetadataRoute } from "next/dist/lib/metadata/get-metadata-route";
import nextConfig from "../next.config";
import { documentedRoutes, walk } from "./api-route-inventory";

/** An address the app answers, and where in the tree it comes from. An
 * operation also says which file handles it, for the one the front skips. */
export type AppAddress =
  | { kind: "operation"; pathname: string; file?: string }
  | { kind: "page" | "file" | "redirect"; pathname: string };

const APP = path.join(process.cwd(), "src/app"), PUBLIC = path.join(process.cwd(), "public");
const slashes = (file: string) => file.split(path.sep).join("/");

/** The addresses one folder of the app answers at: its groups and slots left
 * out, a parameter filled in, an optional catch-all both without and with one. */
function served(folder: string): string[] {
  let addresses = [""];
  for (const segment of folder.split("/").filter(Boolean)) {
    if (/^\(\.+\)/.test(segment)) throw new Error(`An intercepted address, which this walk does not know: ${folder}`);
    if (/^\(.+\)$/.test(segment) || segment.startsWith("@")) continue;
    if (segment.startsWith("_")) return [];
    if (segment.startsWith("[[")) addresses = [...addresses, ...addresses.map(address => `${address}/fixture`)];
    else addresses = addresses.map(address => `${address}/${segment.startsWith("[") ? "fixture" : segment}`);
  }
  return addresses.map(address => address || "/");
}

/** Every address the app's own tree answers: each operation of the API
 * description, each route, page and metadata file, each file served from
 * the public folder, and each redirect of the configuration. */
export async function appAddresses(): Promise<AppAddress[]> {
  if (nextConfig.rewrites) throw new Error("The configuration rewrites addresses, which this walk does not know.");
  // Either would move every address, the framework's data spellings among them.
  if (nextConfig.basePath || nextConfig.i18n) throw new Error("The configuration has a base path or locales, which this walk does not know.");
  const addresses: AppAddress[] = [];
  const handled = new Set<string>();
  for (const file of walk(APP)) {
    const relative = slashes(path.relative(APP, file)), folder = path.posix.dirname(`/${relative}`).slice(1);
    if (/(?:^|\/)route\.(?:ts|tsx|js|jsx)$/.test(relative)) {
      for (const pathname of served(folder)) { handled.add(pathname); addresses.push({ kind: "operation", pathname, file }); }
    } else if (/(?:^|\/)page\.(?:ts|tsx|js|jsx)$/.test(relative)) {
      for (const pathname of served(folder)) addresses.push({ kind: "page", pathname });
    } else if (isMetadataRouteFile(`/${relative}`, ["tsx", "ts", "jsx", "js"], true)) {
      const route = normalizeMetadataRoute(`/${relative.replace(/\.(?:tsx|ts|jsx|js)$/, "")}`).replace(/\/route$/, "");
      const name = path.posix.basename(route);
      for (const at of served(path.posix.dirname(route))) addresses.push({ kind: "file", pathname: path.posix.join(at, name) });
    }
  }
  for (const pathname of new Set(documentedRoutes().map(route => route.path.replaceAll(/\{[^}]+\}/g, "fixture")))) {
    if (!handled.has(pathname)) addresses.push({ kind: "operation", pathname });
  }
  for (const file of walk(PUBLIC)) addresses.push({ kind: "file", pathname: `/${slashes(path.relative(PUBLIC, file))}` });
  for (const { source } of await nextConfig.redirects?.() ?? []) {
    addresses.push({ kind: "redirect", pathname: source.replaceAll(/:[A-Za-z0-9_]+(?:\([^)]*\))?[*+?]?/g, "fixture") });
  }
  return addresses;
}
