import { PostgreSQL } from "@codemirror/lang-sql";
import { classifyReference } from "@/lib/query/reference-forms";

/**
 * The tables a person's SQL names, and where: every name after FROM, JOIN
 * or a comma of a FROM clause that the query does not make itself. Read
 * with the editor's own grammar, so a word in a comment or in quotes is
 * never one, nor is a function, a name defined by WITH, or the day of
 * `extract(year FROM day)`. Pure.
 */
export interface WrittenTable {
  /** The name as the engine reads it, whatever its capitals and quotes:
   * `roads`, or `ada.roads`. */
  key: string;
  /** The name without its quotes, as it was typed. */
  name: string;
  from: number;
  to: number;
}

/** What one query calls the things it reads. A name can stand for several;
 * for each there is the table's key where that goes by its own name, and null
 * for anything else: another name (`roads r`), a query in brackets, a name
 * of WITH, a function. */
interface Scope {
  /** The query around it, whose names it can use too. */
  above: Scope | null;
  names: Map<string, (string | null)[]>;
}

/** A dotted name that stands for a column, or a table with its column. */
export interface Dotted {
  parts: string[];
  /** Where each part begins and ends. */
  spans: { from: number; to: number }[];
  /** A star follows, so all the parts name the table: `roads.*`. */
  star: boolean;
  /** The query it stands in. */
  scope: Scope;
}

export interface WrittenNames {
  tables: WrittenTable[];
  dotted: Dotted[];
  /** A table is read whose name the text does not show as one:
   * `query_table('roads')`. */
  hidden: boolean;
}

type SyntaxNode = ReturnType<typeof PostgreSQL.language.parser.parse>["topNode"];

const NAME = new Set(["Identifier", "QuotedIdentifier", "CompositeIdentifier", "Keyword", "Type", "Builtin"]);
const HOLDS = new Set(["Parens", "Brackets", "Braces"]);
const SPACE = new Set(["LineComment", "BlockComment"]);
/** What ends a FROM clause. */
const ENDS = new Set("SELECT WHERE GROUP HAVING ORDER LIMIT OFFSET WINDOW QUALIFY UNION INTERSECT EXCEPT".split(" "));
/** What is followed by a table when a query begins with it. */
const OPENS = new Set("PIVOT PIVOT_WIDER UNPIVOT PIVOT_LONGER DESCRIBE SUMMARIZE TABLE".split(" "));
/** What a query in brackets begins with. */
const QUERY = new Set(["SELECT", "WITH", "FROM", "VALUES", ...OPENS]);
/** What may follow a table that got no other name. */
const FOLLOWS = new Set(
  [...ENDS, ..."ANTI ASOF CROSS FETCH FOR FULL INNER JOIN LEFT NATURAL ON OUTER PIVOT POSITIONAL RIGHT SEMI TABLESAMPLE UNPIVOT USING".split(" ")],
);
/** Functions that read a table named in a text, or a query written in one. */
const HIDING = new Set(["QUERY", "QUERY_TABLE", "HISTOGRAM", "HISTOGRAM_VALUES"]);

/** What puts a second query beside the first, with names of its own. */
const BESIDE = new Set(["UNION", "INTERSECT", "EXCEPT"]);

const unquoted = (text: string) => (text.startsWith('"') ? text.replace(/^"|"$/g, "").replaceAll('""', '"') : text);

export function writtenNames(sql: string): WrittenNames {
  const tables: WrittenTable[] = [];
  const dotted: Dotted[] = [];
  let hidden = false;

  const partsOf = (node: SyntaxNode): Pick<Dotted, "parts" | "spans"> => {
    if (node.name !== "CompositeIdentifier") return { parts: [unquoted(sql.slice(node.from, node.to))], spans: [{ from: node.from, to: node.to }] };
    const found: Pick<Dotted, "parts" | "spans"> = { parts: [], spans: [] };
    for (let child = node.firstChild; child; child = child.nextSibling) {
      if (!NAME.has(child.name)) continue;
      found.parts.push(unquoted(sql.slice(child.from, child.to)));
      found.spans.push({ from: child.from, to: child.to });
    }
    return found;
  };

  const inside = (node: SyntaxNode): SyntaxNode[] => {
    const all: SyntaxNode[] = [];
    for (let child = node.firstChild; child; child = child.nextSibling) if (!SPACE.has(child.name)) all.push(child);
    // The brackets themselves; the closing one is missing while one types.
    return all.filter((child) => !/^[()[\]{}]$/.test(child.name));
  };
  const comma = (node: SyntaxNode | undefined) => node?.name === "Punctuation" && sql.slice(node.from, node.to) === ",";
  const word = (node: SyntaxNode | undefined) => (node && node.name !== "QuotedIdentifier" && NAME.has(node.name) ? sql.slice(node.from, node.to).toUpperCase() : "");

  /** The names a WITH defines, each at the place of its query: `name
   * [(columns)] AS [NOT MATERIALIZED] (query)`, with a comma between. */
  const definedAfter = (nodes: SyntaxNode[], start: number): Map<number, { name: string; recursive: boolean }> => {
    const names = new Map<number, { name: string; recursive: boolean }>();
    const recursive = word(nodes[start]) === "RECURSIVE";
    let at = recursive ? start + 1 : start;
    while (nodes[at] && NAME.has(nodes[at].name)) {
      const name = partsOf(nodes[at]).parts[0].toLowerCase();
      while (nodes[at] && word(nodes[at]) !== "AS") at++;
      while (nodes[at] && nodes[at].name !== "Parens") at++;
      if (!nodes[at]) break;
      names.set(at, { name, recursive });
      if (!comma(nodes[at + 1])) break;
      at += 2;
    }
    return names;
  };

  /** The other name that is given at this place: `roads r`, `roads AS r`. */
  const givenAt = (nodes: SyntaxNode[], at: number): string | null => {
    const node = word(nodes[at]) === "AS" ? nodes[at + 1] : nodes[at];
    return node && NAME.has(node.name) && !FOLLOWS.has(word(node)) ? partsOf(node).parts[0] : null;
  };
  const call = (scope: Scope, name: string | undefined | null, key: string | null) => {
    if (name) scope.names.set(name.toLowerCase(), [...(scope.names.get(name.toLowerCase()) ?? []), key]);
  };

  /** One run of words: a statement, or what stands in one pair of brackets.
   * `made` are the names of WITH that it can read. `query` when a FROM in it
   * begins a clause, as it does not in `extract(year FROM day)`; `joined`
   * when the brackets stand where a table would. */
  const walk = (nodes: SyntaxNode[], made: ReadonlySet<string>, scope: Scope, query: boolean, joined = false) => {
    const own = new Set(made);
    const defined = new Map<number, { name: string; recursive: boolean }>();
    let here = scope;
    let clause = joined;
    let wanted = joined;
    // The name in front of a table: `FROM r: roads`.
    let before: string | null = null;
    nodes.forEach((node, i) => {
      if (HOLDS.has(node.name)) {
        const held = inside(node);
        const asks = QUERY.has(word(held[0]));
        // A query of WITH reads the names before its own, and its own only
        // where it is RECURSIVE.
        const makes = defined.get(i);
        if (makes?.recursive) own.add(makes.name);
        walk(held, own, asks ? { above: here, names: new Map() } : here, asks, wanted && !asks);
        if (makes) own.add(makes.name);
        if (wanted) call(here, before ?? givenAt(nodes, i + 1), null);
        wanted = false;
        before = null;
        return;
      }
      if (comma(node)) {
        wanted = clause;
        return;
      }
      const says = word(node);
      if (wanted && NAME.has(node.name) && !QUERY.has(says)) {
        if (says === "LATERAL") return;
        const { parts, spans } = partsOf(node);
        const next = nodes[i + 1];
        if (next && sql.slice(next.from, next.to) === ":") {
          before = parts[0];
          return;
        }
        wanted = false;
        const last = parts[parts.length - 1];
        const front = before;
        before = null;
        // A function; or a name with room around its dot, which the grammar
        // does not read as one.
        if (next?.name === "Parens") {
          hidden ||= HIDING.has(last.toUpperCase());
          call(here, front ?? givenAt(nodes, i + 2) ?? last, null);
          return;
        }
        if (next && sql.slice(next.from, next.to).startsWith(".")) return;
        const given = front ?? givenAt(nodes, i + 1);
        const form = classifyReference(parts);
        if (form.form === "engine" || (parts.length === 1 && own.has(last.toLowerCase()))) {
          call(here, given ?? last, null);
          return;
        }
        const key = form.form === "plain" ? form.name : `${form.qualifier}.${form.name}`;
        call(here, given ?? form.name, given === null ? key : null);
        tables.push({ key, name: parts.join("."), from: spans[0].from, to: spans[spans.length - 1].to });
        return;
      }
      if (node.name === "CompositeIdentifier") dotted.push({ ...partsOf(node), star: sql[node.to - 1] === ".", scope: here });
      else if (says === "WITH") for (const [at, one] of definedAfter(nodes, i + 1)) defined.set(at, one);
      // `a IS DISTINCT FROM b` compares.
      else if (says === "FROM") clause = wanted = query && !(word(nodes[i - 1]) === "DISTINCT" && /^(?:IS|NOT)$/.test(word(nodes[i - 2])));
      else if (says === "JOIN" || (i === 0 && OPENS.has(says))) clause = wanted = true;
      else if (ENDS.has(says)) clause = wanted = false;
      if (BESIDE.has(says)) here = { above: scope.above, names: new Map() };
    });
  };

  for (let node = PostgreSQL.language.parser.parse(sql).topNode.firstChild; node; node = node.nextSibling) {
    if (node.name === "Statement") walk(inside(node), new Set(), { above: null, names: new Map() }, true);
  }
  return { tables, dotted, hidden };
}

/** Where each statement of a text begins and ends, without its semicolon. */
export function statementsOf(sql: string): { from: number; to: number }[] {
  const found: { from: number; to: number }[] = [];
  for (let node = PostgreSQL.language.parser.parse(sql).topNode.firstChild; node; node = node.nextSibling) {
    if (node.name !== "Statement") continue;
    let last = node.lastChild;
    while (last?.name === ";") last = last.prevSibling;
    if (last) found.push({ from: node.from, to: last.to });
  }
  return found;
}
