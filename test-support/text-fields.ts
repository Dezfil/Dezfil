import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";

/**
 * Every field of the interface that is typed in, read from the source: the
 * kit's fields, a plain `<input>` or `<textarea>` drawn outside the kit, and
 * the SQL editor. A slider, a colour, a switch, a file and a checkbox are not
 * typed in and are not read.
 */
export interface TextField {
  /** `file :: component`, and `#n` from the second field of a component on. */
  readonly id: string;
  readonly file: string;
  readonly tag: string;
  /** What the code says Escape does to it. */
  readonly escape: Escape;
  /** The place says which value was accepted last, by itself or as a part of a
   * range or a list. */
  readonly saysAccepted: boolean;
}

/**
 * - `old value`: a typed change goes, what stood there before it comes back;
 * - `empties`: a search, whose old value is no search;
 * - `ends the edit`: a name edited in its place, which is shown again;
 * - `keeps the text`: a query or a message, kept while its window is closed;
 * - `nothing`: shown to be copied, not typed in.
 */
export type Escape = "old value" | "empties" | "ends the edit" | "keeps the text" | "nothing";

const KIT = "src/components/ui/Field.tsx";
const KIT_FIELDS = new Set(["TextInput", "NumberInput", "Textarea", "BoxInput"]);
const PLAIN = new Set(["input", "textarea"]);
const EDITOR = "SqlEditor";
const NOT_TYPED = new Set(["checkbox", "radio", "range", "color", "file", "hidden", "button", "submit", "reset", "image"]);

function sources(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const at = path.join(folder, entry.name);
    if (entry.isDirectory()) return entry.name === "testing" ? [] : sources(at);
    return entry.name.endsWith(".tsx") && !entry.name.endsWith(".test.tsx") ? [at] : [];
  });
}

/** The component a field stands in: the nearest function with a capital. */
function componentOf(node: ts.Node): string {
  for (let at: ts.Node | undefined = node.parent; at; at = at.parent) {
    if (ts.isFunctionDeclaration(at) && at.name && /^[A-Z]/.test(at.name.text)) return at.name.text;
    if ((ts.isArrowFunction(at) || ts.isFunctionExpression(at)) && ts.isVariableDeclaration(at.parent) &&
      ts.isIdentifier(at.parent.name) && /^[A-Z]/.test(at.parent.name.text)) return at.parent.name.text;
  }
  return "";
}

function escapeOf(tag: string, given: ReadonlyMap<string, string>): Escape {
  if (tag === EDITOR && given.get("editable") === "{false}") return "nothing";
  if (tag === EDITOR || given.get("accepted") === "{null}") return "keeps the text";
  if (given.has("onCancel")) return "ends the edit";
  if (given.get("accepted") === '""') return "empties";
  return given.get("readOnly") === "" ? "nothing" : "old value";
}

export function textFields(root: string): TextField[] {
  const found: TextField[] = [];
  for (const at of sources(path.join(root, "src")).sort()) {
    const file = path.relative(root, at).split(path.sep).join("/");
    if (file === KIT) continue;
    const text = readFileSync(at, "utf8");
    const seen = new Map<string, number>();
    const visit = (node: ts.Node) => {
      if ((ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) && ts.isIdentifier(node.tagName)) {
        const tag = node.tagName.text;
        const given = new Map(node.attributes.properties.filter(ts.isJsxAttribute)
          .map((attribute) => [attribute.name.getText(source), attribute.initializer?.getText(source) ?? ""] as const));
        const type = given.get("type")?.replace(/^"|"$/g, "");
        if ((KIT_FIELDS.has(tag) || tag === EDITOR || PLAIN.has(tag)) && !(type && NOT_TYPED.has(type))) {
          const place = `${file} :: ${componentOf(node)}`;
          const nth = (seen.get(place) ?? 0) + 1;
          seen.set(place, nth);
          found.push({ id: nth === 1 ? place : `${place} #${nth}`, file, tag, escape: escapeOf(tag, given), saysAccepted: given.has("accepted") || given.has("whole") });
        }
      }
      ts.forEachChild(node, visit);
    };
    const source = ts.createSourceFile(at, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    visit(source);
  }
  return found;
}

export const drawnByTheKit = (field: TextField): boolean => KIT_FIELDS.has(field.tag) || field.tag === EDITOR;
