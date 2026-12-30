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
  /** Which statement of the text it stands in. */
  statement: number;
  /** The query gives it another name there: `roads r`. */
  renamed: boolean;
}

/** A dotted name that stands for a column, or a table with its column. */
interface Dotted {
  statement: number;
  parts: string[];
  /** Where each part begins and ends. */
  spans: { from: number; to: number }[];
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

const unquoted = (text: string) => (text.startsWith('"') ? text.replace(/^"|"$/g, "").replaceAll('""', '"') : text);

export function writtenNames(sql: string): WrittenNames {
  const tables: WrittenTable[] = [];
  const dotted: Dotted[] = [];
  let hidden = false;
  let statement = 0;

  const partsOf = (node: SyntaxNode): Dotted => {
    if (node.name !== "CompositeIdentifier") return { statement, parts: [unquoted(sql.slice(node.from, node.to))], spans: [{ from: node.from, to: node.to }] };
    const found: Dotted = { statement, parts: [], spans: [] };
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

  /** The names a WITH defines: `name [(columns)] AS [NOT MATERIALIZED]
   * (query)`, each after a comma. All are known before any of the queries is
   * read, since a name may stand in its own. */
  const definedAfter = (nodes: SyntaxNode[], start: number): string[] => {
    const names: string[] = [];
    let at = word(nodes[start]) === "RECURSIVE" ? start + 1 : start;
    while (nodes[at] && NAME.has(nodes[at].name)) {
      const name = partsOf(nodes[at]).parts[0].toLowerCase();
      while (nodes[at] && word(nodes[at]) !== "AS") at++;
      while (nodes[at] && nodes[at].name !== "Parens") at++;
      if (!nodes[at]) break;
      names.push(name);
      if (!comma(nodes[at + 1])) break;
      at += 2;
    }
    return names;
  };

  /** One run of words: a statement, or what stands in one pair of brackets.
   * `query` when a FROM in it begins a clause, as it does not in
   * `extract(year FROM day)`; `joined` when the brackets stand where a table
   * would. */
  const walk = (nodes: SyntaxNode[], made: ReadonlySet<string>, query: boolean, joined = false) => {
    const own = new Set(made);
    let clause = joined;
    let wanted = joined;
    nodes.forEach((node, i) => {
      if (HOLDS.has(node.name)) {
        const held = inside(node);
        const asks = QUERY.has(word(held[0]));
        walk(held, own, asks, wanted && !asks);
        wanted = false;
        return;
      }
      if (comma(node)) {
        wanted = clause;
        return;
      }
      const says = word(node);
      if (wanted && NAME.has(node.name) && !QUERY.has(says)) {
        if (says === "LATERAL") return;
        wanted = false;
        // A function; or a name with room around its dot, which the grammar
        // does not read as one.
        const next = nodes[i + 1];
        if (next?.name === "Parens") hidden ||= HIDING.has(says);
        if (next?.name === "Parens" || (next && sql.slice(next.from, next.to).startsWith("."))) return;
        const { parts, spans } = partsOf(node);
        const form = classifyReference(parts);
        if (form.form === "engine" || (parts.length === 1 && own.has(parts[0].toLowerCase()))) return;
        tables.push({
          key: form.form === "plain" ? form.name : `${form.qualifier}.${form.name}`,
          name: parts.join("."),
          from: spans[0].from,
          to: spans[spans.length - 1].to,
          statement,
          renamed: next !== undefined && NAME.has(next.name) && !FOLLOWS.has(word(next)),
        });
        return;
      }
      if (node.name === "CompositeIdentifier") dotted.push(partsOf(node));
      else if (says === "WITH") for (const name of definedAfter(nodes, i + 1)) own.add(name);
      // `a IS DISTINCT FROM b` compares.
      else if (says === "FROM") clause = wanted = query && !(word(nodes[i - 1]) === "DISTINCT" && /^(?:IS|NOT)$/.test(word(nodes[i - 2])));
      else if (says === "JOIN" || (i === 0 && OPENS.has(says))) clause = wanted = true;
      else if (ENDS.has(says)) clause = wanted = false;
    });
  };

  for (let node = PostgreSQL.language.parser.parse(sql).topNode.firstChild; node; node = node.nextSibling) {
    if (node.name === "Statement") walk(inside(node), new Set(), true);
    statement++;
  }
  return { tables, dotted, hidden };
}
