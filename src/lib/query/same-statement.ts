/**
 * Whether two trees of the engine say the same statement. Where a part stands
 * in its text is no matter, and a part that one of them leaves out is the same
 * as an empty one.
 */
type Node = Record<string, unknown>;
const isNode = (value: unknown): value is Node => typeof value === "object" && value !== null && !Array.isArray(value);
const place = (key: string) => key.startsWith("query_location");
/** What follows a star. The engine keeps these in no order, and each only once. */
const UNORDERED = new Set(["exclude_list", "qualified_exclude_list", "replace_list", "rename_list"]);

function empty(value: unknown): boolean {
  if (Array.isArray(value)) return value.length === 0;
  if (isNode(value)) return Object.keys(value).length === 1 && Array.isArray(value.map) && value.map.length === 0;
  return value === undefined || value === null || value === "" || value === false;
}

/** Whether a node says nothing beyond the parts named here. */
const saysOnly = (node: Node, parts: Node): boolean =>
  Object.entries(node).every(([key, value]) => place(key) || (key in parts ? parts[key] === undefined || parts[key] === value : empty(value)));

/** The engine writes the rows of `(VALUES …) AS v` as a query of their own with
 * the same name, one more each time that it writes them. All mean the rows. */
function rowsOf(value: Node): Node {
  if (value.type !== "SUBQUERY" || !isNode(value.subquery) || !isNode(value.subquery.node)) return value;
  const { subquery, alias } = value, query = value.subquery.node;
  const star = Array.isArray(query.select_list) && query.select_list.length === 1 ? query.select_list[0] : null;
  if (!isNode(query.from_table) || !isNode(star)) return value;
  const rows = rowsOf(query.from_table);
  return rows.type === "EXPRESSION_LIST" && rows.alias === alias
    && saysOnly(value, { type: "SUBQUERY", alias: undefined, subquery: undefined })
    && saysOnly(subquery as Node, { node: undefined })
    && saysOnly(query, { type: "SELECT_NODE", select_list: undefined, from_table: undefined, aggregate_handling: "STANDARD_HANDLING" })
    && saysOnly(star, { class: "STAR", type: "STAR" }) ? rows : value;
}

const sameParts = (one: unknown, other: unknown): boolean =>
  Array.isArray(one) && Array.isArray(other)
    ? one.length === other.length && one.every((part) => other.some((each) => sameStatement(part, each))) && other.every((part) => one.some((each) => sameStatement(part, each)))
    : sameStatement(one, other);

export function sameStatement(one: unknown, other: unknown): boolean {
  if (Array.isArray(one) && Array.isArray(other)) return one.length === other.length && one.every((value, i) => sameStatement(value, other[i]));
  if (isNode(one) && isNode(other)) {
    const [a, b] = [rowsOf(one), rowsOf(other)];
    return [...new Set([...Object.keys(a), ...Object.keys(b)])]
      .every((key) => place(key) || (UNORDERED.has(key) ? sameParts : sameStatement)(a[key], b[key]));
  }
  return Object.is(one, other) || (empty(one) && empty(other));
}
