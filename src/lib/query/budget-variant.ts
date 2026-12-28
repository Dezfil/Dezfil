import { DuckDBStructValue, DuckDBVariantValue, JsonDuckDBValueConverter, VARIANT, type DuckDBType, type DuckDBValue, type DuckDBVector } from "@duckdb/node-api";
import { jsonBytes, type ByteBudget } from "./result-budget";
import { ApiError } from "@/lib/api/errors";
import { setOwn } from "./set-own";

/** One row's nodes, and where each of its lists starts. */
interface Row {
  blob: Uint8Array; view: DataView;
  valuesOffset: number; valuesLength: number; childrenOffset: number; childrenLength: number; keysOffset: number; keysLength: number;
}
interface Items { getItem(index: number): unknown }
interface Lists { getEntryOffset(index: number): number; getEntryLength(index: number): number }
/** The library's variant vector as it holds a column. */
interface HeldVariants {
  structVec: { isItemValid(index: number): boolean };
  dataBlob: { getItemBytes(index: number): Uint8Array | null };
  valuesList: Lists; childrenList: Lists; keysList: Lists;
  typeIdVec: Items; byteOffsetVec: Items; keysIdxVec: Items; valuesIdxVec: Items; keysEntry: Items;
  checkChildrenSlice(first: number, count: number, row: Row): void;
  decodeNode(value: number, row: Row): { value: DuckDBValue; type: DuckDBType };
}

/** The tags of a variant's nodes that hold others, and of those that hold
 * bytes of any length behind that length. */
const OBJECT = 29, ARRAY = 30, OF_ANY_LENGTH = new Set([16, 17, 31, 32, 33]);

/** How deep a variant's values may stand in each other. */
const DEEPEST = 1000;

/** A number in groups of seven bits, and the place after it. */
function varint(view: DataView, at: number): [value: number, after: number] {
  let value = 0;
  for (let factor = 1; ; factor *= 128) {
    const byte = view.getUint8(at++);
    value += (byte & 127) * factor;
    if (byte < 128) return [value, at];
  }
}

/** A variant's value, each part of it admitted before it is decoded. The
 * vector's own `getItem` would decode the whole tree first. */
export function decodeVariant(vector: DuckDBVector, index: number, budget: ByteBudget): unknown {
  const held = vector as unknown as HeldVariants;
  const blob = held.structVec.isItemValid(index) ? held.dataBlob.getItemBytes(index) : null;
  if (blob === null) { budget.take(4); return null; }
  const row: Row = {
    blob, view: new DataView(blob.buffer, blob.byteOffset, blob.byteLength),
    valuesOffset: held.valuesList.getEntryOffset(index), valuesLength: held.valuesList.getEntryLength(index),
    childrenOffset: held.childrenList.getEntryOffset(index), childrenLength: held.childrenList.getEntryLength(index),
    keysOffset: held.keysList.getEntryOffset(index), keysLength: held.keysList.getEntryLength(index),
  };
  function node(value: number, depth: number): unknown {
    if (depth > DEEPEST) throw new ApiError("sql_error", `A variant in the result is nested more than ${DEEPEST} levels deep. Take out the part that is needed, or cast it to JSON.`, 400);
    const nested = depth > 0;
    const tag = Number(held.typeIdVec.getItem(row.valuesOffset + value)), at = Number(held.byteOffsetVec.getItem(row.valuesOffset + value));
    if (tag !== OBJECT && tag !== ARRAY) return leaf(value, nested, OF_ANY_LENGTH.has(tag) ? varint(row.view, at)[0] : 0);
    const [count, after] = varint(row.view, at), first = count ? varint(row.view, after)[0] : 0;
    held.checkChildrenSlice(first, count, row);
    budget.take(2 + Math.max(0, count - 1));
    const list: unknown[] = [], object: Record<string, unknown> = {};
    for (let i = 0; i < count; i++) {
      const child = row.childrenOffset + first + i, of = Number(held.valuesIdxVec.getItem(child));
      if (tag === ARRAY) { list.push(node(of, depth + 1)); continue; }
      const key = String(held.keysEntry.getItem(row.keysOffset + Number(held.keysIdxVec.getItem(child))));
      budget.take(jsonBytes(key) + 1);
      setOwn(object, key, node(of, depth + 1));
    }
    return tag === ARRAY ? list : object;
  }
  /** `bytes` is what the value takes as it stands, and its JSON is no shorter. */
  function leaf(value: number, nested: boolean, bytes: number): unknown {
    budget.take(bytes);
    const read = held.decodeNode(value, row);
    // The client's container walker infers nested scalar types; a top-level
    // variant retains its explicit native type instead.
    const json = nested
      ? (JsonDuckDBValueConverter(new DuckDBVariantValue(new DuckDBStructValue({ v: read.value })), VARIANT, JsonDuckDBValueConverter) as { v: unknown }).v
      : JsonDuckDBValueConverter(new DuckDBVariantValue(read.value, read.type), VARIANT, JsonDuckDBValueConverter);
    budget.take(Math.max(0, jsonBytes(json) - bytes));
    return json;
  }
  return node(0, 0);
}
