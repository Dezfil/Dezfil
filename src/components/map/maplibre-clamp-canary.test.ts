// Inspect the installed ESM artifacts, including shared chunks. The pole
// clamp is a callback handed to MapLibre's public setter; the camera stores
// it, publishes it into the context its constrain step reads, and that step
// answers with the callback's result. Each link must hold by name, so an
// upgrade that drops one fails here before pole coverage is silently lost.
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const packageDir = dirname(require.resolve("maplibre-gl/package.json"));
const bundles = ["maplibre-gl.mjs", "maplibre-gl-dev.mjs"] as const;

function nodes(root: ts.Node, predicate: (node: ts.Node) => boolean): ts.Node[] {
  const found: ts.Node[] = [];
  const visit = (node: ts.Node) => {
    if (predicate(node)) found.push(node);
    ts.forEachChild(node, visit);
  };
  visit(root);
  return found;
}

function name(node: ts.NamedDeclaration) {
  return node.name && ts.isIdentifier(node.name) ? node.name.text : "";
}

function method(node: ts.Node, key: string): node is ts.MethodDeclaration {
  return ts.isMethodDeclaration(node) && name(node) === key;
}

function call(node: ts.Node, key: string): node is ts.CallExpression {
  return ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)
    && node.expression.name.text === key;
}

function guarantee(value: unknown, label: string, entry: string): asserts value {
  if (!value) throw new Error(`MapLibre pole clamp (${entry}): ${label}`);
}

function graph(dir: string, entry: string) {
  const files = new Map<string, ts.SourceFile>();
  const visit = (filename: string) => {
    if (files.has(filename)) return;
    const source = ts.createSourceFile(filename, readFileSync(filename, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
    files.set(filename, source);
    for (const node of nodes(source, (node) => ts.isImportDeclaration(node) || ts.isExportDeclaration(node))) {
      const specifier = (node as ts.ImportDeclaration | ts.ExportDeclaration).moduleSpecifier;
      if (specifier && ts.isStringLiteral(specifier) && specifier.text.startsWith(".")) {
        visit(resolve(dirname(filename), specifier.text));
      }
    }
  };
  visit(join(dir, "dist", entry));
  return files;
}

function mentions(node: ts.Node, identifier: string) {
  return (ts.isIdentifier(node) && node.text === identifier)
    || nodes(node, child => ts.isIdentifier(child) && child.text === identifier).length > 0;
}

function property(node: ts.Node, key: string): node is ts.PropertyAssignment {
  return ts.isPropertyAssignment(node) && ts.isIdentifier(node.name) && node.name.text === key;
}

// The expression's value leaves its function: through a return statement
// or a concise arrow body, passing only through expressions on the way.
function returned(node: ts.Node) {
  for (let at = node.parent; at; at = at.parent) {
    if (ts.isReturnStatement(at)) return true;
    if (ts.isArrowFunction(at)) return at.body === node;
    if (!ts.isExpression(at)) return false;
    node = at;
  }
  return false;
}

function inspect(dir: string, entry: string) {
  const files = graph(dir, entry);
  const all = [...files.values()].flatMap(source => nodes(source, () => true));
  const setter = all.find(node => method(node, "setTransformConstrain")) as ts.MethodDeclaration | undefined;
  guarantee(setter, "public map-level setter is missing", entry);
  const param = setter.parameters[0]?.name.getText();
  const handOff = nodes(setter, node => call(node, "setConstrainOverride")) as ts.CallExpression[];
  guarantee(param && handOff.some(node => node.arguments.some(argument => mentions(argument, param))),
    "public setter no longer forwards the callback to the camera", entry);

  const assignments = (node: ts.Node) => nodes(node, child =>
    ts.isBinaryExpression(child) && child.operatorToken.kind === ts.SyntaxKind.EqualsToken
      && ts.isPropertyAccessExpression(child.left) && child.left.expression.kind === ts.SyntaxKind.ThisKeyword
      && child.left.name.text === "_constrainOverride") as ts.BinaryExpression[];
  const stores = all.filter(node => method(node, "setConstrainOverride") && assignments(node).some(child =>
    ts.isIdentifier(child.right) && child.right.text === node.parameters[0]?.name.getText(),
  )) as ts.MethodDeclaration[];
  guarantee(stores.length === 1, "camera callback storage is missing or ambiguous", entry);

  // The context the constrain step reads is rebuilt by the camera's
  // `context` accessor; the constructor's copy alone would serve only a
  // callback given at construction, and the app sets its own afterwards.
  const accessors = nodes(stores[0].parent, node => ts.isGetAccessorDeclaration(node) && name(node) === "context");
  const published = accessors.flatMap(accessor => nodes(accessor, node => property(node, "constrainOverride")
    && ts.isPropertyAccessExpression(node.initializer)
    && node.initializer.expression.kind === ts.SyntaxKind.ThisKeyword
    && node.initializer.name.text === "_constrainOverride")) as ts.PropertyAssignment[];
  guarantee(published.length > 0, "stored callback no longer reaches the camera's constrain context", entry);

  const carried = all.filter(node => property(node, "constrainOverride")
    && nodes(node.initializer, child => ts.isPropertyAccessExpression(child)
      && child.name.text === "constrainOverride").length > 0) as ts.PropertyAssignment[];
  guarantee(carried.length > 0, "camera context no longer carries the callback", entry);

  const invocations = all.filter(node => call(node, "constrainOverride") && returned(node)) as ts.CallExpression[];
  guarantee(invocations.length === 1, "constrain path no longer invokes the stored callback", entry);
  return { setter, handOff, store: assignments(stores[0]), published, carried, invocation: invocations[0] };
}

function assertTypings(dir: string) {
  const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  const filename = resolve(dir, pkg.exports["."].types);
  const source = ts.createSourceFile(filename, readFileSync(filename, "utf8"), ts.ScriptTarget.Latest, true);
  guarantee(nodes(source, node => method(node, "setTransformConstrain")).length === 1,
    "public map-level setter is absent from installed typings", "typings");
}

function scratchArtifacts(run: (dir: string) => void) {
  const scratch = mkdtempSync(join(tmpdir(), "dezfil-clamp-canary-"));
  try {
    cpSync(join(packageDir, "package.json"), join(scratch, "package.json"));
    cpSync(join(packageDir, "dist"), join(scratch, "dist"), { recursive: true });
    run(scratch);
  } finally { rmSync(scratch, { recursive: true, force: true }); }
}

function replace(targets: ts.Node | ts.Node[], replacement: string) {
  const list = Array.isArray(targets) ? targets : [targets];
  const source = list[0].getSourceFile();
  expect(list.every(node => node.getSourceFile() === source)).toBe(true);
  let text = source.text;
  for (const node of [...list].sort((a, b) => b.getStart() - a.getStart())) {
    text = text.slice(0, node.getStart()) + replacement + text.slice(node.end);
  }
  writeFileSync(source.fileName, text);
}

describe("MapLibre public pole-clamp canary", () => {
  it("declares the setter in the installed public typings", () => assertTypings(packageDir));

  for (const entry of bundles) {
    it(`${entry} forwards, stores and honors the public constraint`, () => inspect(packageDir, entry));

    it(`${entry} fails by name when its public setter is removed`, () => {
      scratchArtifacts(dir => {
        const { setter } = inspect(dir, entry);
        replace(setter, "");
        assertTypings(dir);
        expect(() => inspect(dir, entry)).toThrow("public map-level setter is missing");
        inspect(dir, bundles.find(other => other !== entry)!);
      });
    });

    it(`${entry} fails by name when its setter hands the camera something else`, () => {
      scratchArtifacts(dir => {
        const { handOff } = inspect(dir, entry);
        replace(handOff.flatMap(node => [...node.arguments]), "null");
        assertTypings(dir);
        expect(() => inspect(dir, entry)).toThrow("public setter no longer forwards the callback to the camera");
        inspect(dir, bundles.find(other => other !== entry)!);
      });
    });

    it(`${entry} fails by name when the camera stores something else`, () => {
      scratchArtifacts(dir => {
        const { store } = inspect(dir, entry);
        replace(store.map(node => node.right), "null");
        assertTypings(dir);
        expect(() => inspect(dir, entry)).toThrow("camera callback storage is missing or ambiguous");
        inspect(dir, bundles.find(other => other !== entry)!);
      });
    });

    it(`${entry} fails by name when the stored callback stays out of the constrain context`, () => {
      scratchArtifacts(dir => {
        const { published } = inspect(dir, entry);
        replace(published.map(node => node.initializer), "null");
        assertTypings(dir);
        expect(() => inspect(dir, entry)).toThrow("stored callback no longer reaches the camera's constrain context");
        inspect(dir, bundles.find(other => other !== entry)!);
      });
    });

    it(`${entry} fails by name when the constrain context drops the callback`, () => {
      scratchArtifacts(dir => {
        const { carried } = inspect(dir, entry);
        replace(carried.map(node => node.initializer), "null");
        assertTypings(dir);
        expect(() => inspect(dir, entry)).toThrow("camera context no longer carries the callback");
        inspect(dir, bundles.find(other => other !== entry)!);
      });
    });

    it(`${entry} fails by name when its callback is stored but ignored`, () => {
      scratchArtifacts(dir => {
        const { invocation } = inspect(dir, entry);
        const argumentsText = invocation.arguments.map(argument => argument.getText()).join(",");
        replace(invocation, `this._callbacks.defaultConstrain(${argumentsText})`);
        assertTypings(dir);
        expect(() => inspect(dir, entry)).toThrow("constrain path no longer invokes the stored callback");
        inspect(dir, bundles.find(other => other !== entry)!);
      });
    });
  }
});
