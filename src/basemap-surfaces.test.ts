import { describe, it, expect } from "vitest";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";

/**
 * Two lists that keep the built-in basemaps on the host the operator chose.
 *
 * The first names every module that creates a map and every place that shows
 * one. A place that draws a map must take its style from the instance's own
 * answer, and only a browser can show that it does. So a new one fails here
 * until it is written down, and whoever writes it down adds the surface to
 * the journeys in e2e/built-in-basemaps.spec.ts in the same change.
 *
 * The second names every shipped file that may know the default host. Any
 * other file that knows it could send a browser there on an instance that
 * was set up to keep away from it.
 *
 * Both are held in both directions: an entry that is no longer true fails.
 */

const CODE = /\.(?:[cm]?[jt]s|[jt]sx)$/;
const TEST_ONLY = /\.(?:test|spec)\.|(?:^|\/)(?:test-support|fixtures)\//;

function filesUnder(folder: string, kind: RegExp): string[] {
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && kind.test(entry.name))
    .map((entry) => path.join(entry.parentPath, entry.name).split(path.sep).join("/"))
    .filter((file) => !TEST_ONLY.test(file))
    .sort();
}

const parse = (file: string, source: string) =>
  ts.createSourceFile(file, source, ts.ScriptTarget.Latest, false);

function everyNode(root: ts.Node, visit: (node: ts.Node) => void): void {
  visit(root);
  ts.forEachChild(root, (child) => everyNode(child, visit));
}

/** What a module takes from others at run time, by the names it gives them:
 * `*` for the whole module, however it was loaded. */
function taken(file: ts.SourceFile): { from: string; name: string; as: string }[] {
  const out: { from: string; name: string; as: string }[] = [];
  everyNode(file, (node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteralLike(node.moduleSpecifier)) {
      const from = node.moduleSpecifier.text;
      const clause = node.importClause;
      if (clause?.isTypeOnly) return;
      if (clause?.name) out.push({ from, name: "default", as: clause.name.text });
      const named = clause?.namedBindings;
      if (named && ts.isNamespaceImport(named)) out.push({ from, name: "*", as: named.name.text });
      else if (named) {
        for (const one of named.elements) {
          if (!one.isTypeOnly) out.push({ from, name: (one.propertyName ?? one.name).text, as: one.name.text });
        }
      }
    } else if (ts.isExportDeclaration(node) && !node.isTypeOnly && node.moduleSpecifier && ts.isStringLiteralLike(node.moduleSpecifier)) {
      out.push({ from: node.moduleSpecifier.text, name: "*", as: "" });
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const from = node.arguments[0];
      if (from && ts.isStringLiteralLike(from)) out.push({ from: from.text, name: "*", as: "" });
    }
  });
  return out;
}

const MAP_LIBRARY = /^(?:maplibre-gl(?:\/.*)?|@\/lib\/maplibre)$/;

/** Whether a module calls the map library's own constructor, under whatever
 * name it took it. The language's `new Map()` is not one. */
function createsMap(file: string, source: string): boolean {
  if (!source.includes("maplibre")) return false;
  const parsed = parse(file, source);
  const fromLibrary = taken(parsed).filter((one) => MAP_LIBRARY.test(one.from));
  if (fromLibrary.length === 0) return false;
  let found = false;
  everyNode(parsed, (node) => {
    if (!ts.isNewExpression(node)) return;
    const made = node.expression;
    if (ts.isPropertyAccessExpression(made)) found ||= made.name.text === "Map";
    else if (ts.isIdentifier(made)) found ||= fromLibrary.some((one) => one.name === "Map" && one.as === made.text);
  });
  return found;
}

const modules = new Map(filesUnder("src", CODE).map((file) => [file, readFileSync(file, "utf8")]));

/** Every component that holds a map and every place that shows it, up to the
 * one that tells a reader where they are. */
const SHOWN_IN: Record<string, Record<string, string>> = {
  "src/components/map/MapCanvas.tsx": {
    "src/components/builder/MapPresentation.tsx": "the map a person works on or reads",
    "src/components/builder/export/ExportComposition.tsx": "the picture of a map",
    "src/components/map/map-code.ts": "nowhere: the code, loaded ahead of the map that is shown",
    "src/components/viewer/PublishedView.tsx": "a published map, on a wide page and on a phone",
  },
  "src/components/builder/MapPresentation.tsx": {
    "src/components/builder/MapBuilder.tsx": "the builder, for an editor",
    "src/components/reader/MapReader.tsx": "a map for someone who may only view it, and a template's map",
  },
  "src/components/builder/export/ExportComposition.tsx": {
    "src/app/render/[id]/RenderExportView.tsx": "the page the server photographs",
    "src/components/builder/export/ExportImageCard.tsx": "the image export's preview in the builder",
  },
  "src/components/viewer/PublishedView.tsx": {
    "src/app/v/[token]/page.tsx": "a published map's link and its embed",
    "src/components/map-preview/MapPreview.tsx": "the reader's page over the builder, before it is public",
  },
  "src/components/map-preview/MapPreview.tsx": {
    "src/components/builder/BuilderPreview.tsx": "the builder's Preview",
  },
  "src/components/map/FeaturePreviewMap.tsx": {
    "src/components/TablePreviewMap.tsx": "the map of a dataset",
    "src/components/set-geometry/ChoicePreviewMap.tsx": "the map of a geometry choice",
    "src/components/sql/ResultMap.tsx": "the map of an SQL result",
    "src/components/sql/ResultsPane.tsx": "the map of a table picked in the SQL workspace",
    "src/components/workflow-canvas/MapTab.tsx": "a workflow's Map tab",
  },
  "src/components/TablePreviewMap.tsx": {
    "src/components/TableDetailScreen.tsx": "a dataset's page",
  },
  "src/components/set-geometry/ChoicePreviewMap.tsx": {
    "src/components/TableDetailScreen.tsx": "a dataset's page, while its geometry is chosen",
  },
  "src/components/sql/ResultMap.tsx": {
    "src/components/sql/ResultsPane.tsx": "the SQL workspace's results",
  },
  "src/components/sql/ResultsPane.tsx": {
    "src/components/sql/SqlConsole.tsx": "the SQL workspace",
  },
  "src/components/workflow-canvas/MapTab.tsx": {
    "src/components/workflow-canvas/ResultsBand.tsx": "a workflow's results",
  },
  "src/components/MiniMap.tsx": {
    "src/components/OsmPane.tsx": "the area picker for OpenStreetMap",
    "src/components/OverturePane.tsx": "the area picker for Overture Maps",
  },
  "src/app/render/table/[id]/TablePictureView.tsx": {
    "src/app/render/table/[id]/page.tsx": "the page the server photographs for a dataset's card",
  },
  "src/components/OsmPane.tsx": {
    "src/components/AddDataDialog.tsx": "Add data",
    "src/components/builder/add-layer/AddLayerCatalog.tsx": "Add layer",
  },
  "src/components/OverturePane.tsx": {
    "src/components/AddDataDialog.tsx": "Add data",
    "src/components/builder/add-layer/AddLayerCatalog.tsx": "Add layer",
  },
};

/** The modules that load a component, by what their imports lead to. */
function loadersOf(component: string): string[] {
  const name = path.posix.basename(component, path.posix.extname(component));
  return [...modules].filter(([file, source]) => source.includes(name) && taken(parse(file, source)).some((one) => {
    const base = one.from.startsWith("@/") ? `src/${one.from.slice(2)}`
      : one.from.startsWith(".") ? path.posix.join(path.posix.dirname(file), one.from) : null;
    return base !== null && [base, `${base}.ts`, `${base}.tsx`].includes(component);
  })).map(([file]) => file);
}

describe("where the app draws a map", () => {
  it("tells the map library's constructor from the language's own Map", () => {
    const whole = 'import * as maplibregl from "@/lib/maplibre";\n';
    expect(createsMap("a.ts", `${whole}new maplibregl.Map({ container });`)).toBe(true);
    expect(createsMap("a.ts", 'import { Map as Drawn } from "maplibre-gl"; new Drawn({ container });')).toBe(true);
    expect(createsMap("a.ts", 'import library from "maplibre-gl"; new library.Map({ container });')).toBe(true);
    expect(createsMap("a.ts", `${whole}new maplibregl.Marker(); new Map();`)).toBe(false);
    expect(createsMap("a.ts", 'import type { Map } from "maplibre-gl"; const seen = new Map();')).toBe(false);
  });

  it("creates one in four modules and no other", () => {
    expect([...modules].filter(([file, source]) => createsMap(file, source)).map(([file]) => file)).toEqual([
      "src/app/render/table/[id]/TablePictureView.tsx",
      "src/components/MiniMap.tsx",
      "src/components/map/FeaturePreviewMap.tsx",
      "src/components/map/MapCanvas.tsx",
    ]);
  });

  it.each(Object.entries(SHOWN_IN))("shows %s in the places written down and no other", (component, places) => {
    expect(loadersOf(component)).toEqual(Object.keys(places).sort());
  });
});

const DEFAULT_HOST = "tiles.openfreemap.org";
const DEFAULT_ADDRESSES = /^DEFAULT_BUILT_IN_/;

/** The shipped files that may know the default host, and what for. */
const KNOWS_DEFAULT_HOST: Record<string, string> = {
  "src/lib/basemap-default-host.ts": "the one place that holds it",
  "src/lib/built-in-basemaps.ts": "uses it where no host is named",
  "src/lib/settings/catalogue.ts": "documents the variable's default",
  "src/lib/templates/copy.ts": "a shipped template's picture was drawn from it",
  "src/lib/picture-credit.ts": "a picture drawn from it in the past keeps its credit",
  "src/lib/api/openapi-example-answers.ts": "the API description's example answers",
};

/** What a file's code says, with its comments left out. */
function saidIn(file: string, source: string): string[] {
  if (!CODE.test(file)) return [source];
  const said: string[] = [];
  everyNode(parse(file, source), (node) => {
    if (ts.isIdentifier(node) || ts.isStringLiteralLike(node) || ts.isJsxText(node) || ts.isTemplateLiteralToken(node) ||
        ts.isRegularExpressionLiteral(node)) said.push(node.text);
  });
  return said;
}

function knowsDefaultHost(file: string, source: string): boolean {
  if (!/openfreemap|DEFAULT_BUILT_IN_/i.test(source)) return false;
  return saidIn(file, source).some((word) =>
    DEFAULT_ADDRESSES.test(word) || word.replaceAll("\\", "").toLowerCase().includes(DEFAULT_HOST));
}

describe("which shipped files know the default host", () => {
  it("reads code, and not what a comment says", () => {
    expect(knowsDefaultHost("a.ts", `const url = "https://${DEFAULT_HOST}/styles/dark";`)).toBe(true);
    expect(knowsDefaultHost("a.ts", "const url = `https://tiles.openfreemap.org/styles/${name}`;")).toBe(true);
    expect(knowsDefaultHost("a.ts", "const ours = /tiles\\.openfreemap\\.org/;")).toBe(true);
    expect(knowsDefaultHost("a.tsx", `const line = <p>From {name} at ${DEFAULT_HOST}</p>;`)).toBe(true);
    expect(knowsDefaultHost("a.ts", 'import { DEFAULT_BUILT_IN_ADDRESSES } from "./basemap-default-host";')).toBe(true);
    expect(knowsDefaultHost("a.ts", `// ${DEFAULT_HOST}\n/** DEFAULT_BUILT_IN_HOST */\nconst name = "OpenFreeMap";`)).toBe(false);
    expect(knowsDefaultHost("a.json", `{ "url": "https://${DEFAULT_HOST}/styles/dark" }`)).toBe(true);
  });

  it("is the list written down and no other", () => {
    const TEXT = /\.(?:json|css|html|svg|txt|xml|webmanifest)$/;
    const beside = [
      "next.config.ts", "scripts/admin-recover.mjs", "scripts/ingress-preload.mjs", "scripts/preload-options.mjs",
      ...filesUnder("src", TEXT),
      ...filesUnder("templates", TEXT),
      ...(existsSync("public") ? [...filesUnder("public", TEXT), ...filesUnder("public", CODE)] : []),
    ].map((file) => [file, readFileSync(file, "utf8")] as const);
    const shipped = [...modules, ...beside];
    expect(shipped.filter(([file, source]) => knowsDefaultHost(file, source)).map(([file]) => file).sort())
      .toEqual(Object.keys(KNOWS_DEFAULT_HOST).sort());
  });
});
