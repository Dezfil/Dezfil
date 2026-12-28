import ddb from "@duckdb/node-bindings";

/**
 * The columns of a result as they travel from the engine's process to the
 * server: the engine's own column data, read straight from its memory, and
 * put together again by `read-columns.ts`. Text leaves its pointers behind
 * and travels as one run of bytes with the place where each value ends.
 */

const T = ddb.Type;
/** The array each fixed-width type is kept in, and how many of its items one
 * value takes. */
const ITEMS = {
  [T.BOOLEAN]: [Uint8Array, 1], [T.TINYINT]: [Int8Array, 1], [T.UTINYINT]: [Uint8Array, 1],
  [T.SMALLINT]: [Int16Array, 1], [T.USMALLINT]: [Uint16Array, 1],
  [T.INTEGER]: [Int32Array, 1], [T.UINTEGER]: [Uint32Array, 1], [T.FLOAT]: [Float32Array, 1], [T.DATE]: [Int32Array, 1],
  [T.BIGINT]: [BigInt64Array, 1], [T.UBIGINT]: [BigUint64Array, 1], [T.DOUBLE]: [Float64Array, 1],
  [T.TIMESTAMP]: [BigInt64Array, 1], [T.TIMESTAMP_S]: [BigInt64Array, 1], [T.TIMESTAMP_MS]: [BigInt64Array, 1],
  [T.TIMESTAMP_NS]: [BigInt64Array, 1], [T.TIMESTAMP_TZ]: [BigInt64Array, 1], [T.TIMESTAMP_TZ_NS]: [BigInt64Array, 1], [T.TIME]: [BigInt64Array, 1],
  [T.TIME_NS]: [BigInt64Array, 1], [T.TIME_TZ]: [BigUint64Array, 1],
  [T.HUGEINT]: [Uint8Array, 16], [T.UHUGEINT]: [Uint8Array, 16], [T.UUID]: [Uint8Array, 16], [T.INTERVAL]: [Uint8Array, 16],
};
const TEXT = new Set([T.VARCHAR, T.BLOB, T.BIT, T.BIGNUM, T.GEOMETRY]);
const leaf = (typeId) => ({ typeId });
const struct = (...entryTypes) => ({ typeId: T.STRUCT, entryTypes });
const list = (valueType) => ({ typeId: T.LIST, valueType });
/** How the engine lays a variant out. */
const VARIANT = struct(list(leaf(T.VARCHAR)), list(struct(leaf(T.UINTEGER), leaf(T.UINTEGER))),
  list(struct(leaf(T.UTINYINT), leaf(T.UINTEGER))), leaf(T.BLOB));

/** The type whose layout this one has. */
function laidOut(type) {
  switch (type.typeId) {
    case T.MAP: return list(struct(type.keyType, type.valueType));
    case T.UNION: return struct(leaf(T.UTINYINT), ...type.memberTypes);
    case T.VARIANT: return VARIANT;
    default: return type;
  }
}

function fixed(type) {
  if (type.typeId === T.DECIMAL) return type.width <= 4 ? [Uint8Array, 2] : type.width <= 9 ? [Uint8Array, 4] : type.width <= 18 ? [Uint8Array, 8] : [Uint8Array, 16];
  if (type.typeId === T.ENUM) return ITEMS[type.internalTypeId];
  const items = ITEMS[type.typeId];
  if (!items) throw new Error(`A column of type ${type.typeId} cannot be read.`);
  return items;
}

const validityOf = (vector, end) => ddb.vector_get_validity(vector, Math.ceil(end / 64) * 8) || null;
const isValid = (bits, row) => !bits || (bits[row >> 3] & (1 << (row & 7))) !== 0;

/** The part of a list's child that the rows from `from` on use. */
function childRange(vector, from, count) {
  const raw = ddb.vector_get_data(vector, (from + count) * 16);
  const entries = new BigUint64Array(raw.buffer, raw.byteOffset, (from + count) * 2), bits = validityOf(vector, from + count);
  let low = Infinity, high = 0;
  for (let row = from; row < from + count; row++) {
    const length = isValid(bits, row) ? Number(entries[row * 2 + 1]) : 0;
    if (!length) continue;
    const start = Number(entries[row * 2]);
    low = Math.min(low, start); high = Math.max(high, start + length);
  }
  return { entries, bits, low: high ? low : 0, high };
}

/** What the rows from `from` on weigh, in bytes, before anything is copied. */
export function weigh(vector, type, from, count) {
  const layout = laidOut(type);
  if (!count) return 0;
  if (TEXT.has(layout.typeId)) {
    const raw = ddb.vector_get_data(vector, (from + count) * 16), view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength), bits = validityOf(vector, from + count);
    let bytes = count * 4;
    for (let row = from; row < from + count; row++) if (isValid(bits, row)) bytes += view.getUint32(row * 16, true);
    return bytes;
  }
  if (layout.typeId === T.STRUCT) return layout.entryTypes.reduce((sum, entry, i) => sum + weigh(ddb.struct_vector_get_child(vector, i), entry, from, count), count);
  if (layout.typeId === T.LIST) {
    const { low, high } = childRange(vector, from, count);
    return count * 16 + weigh(ddb.list_vector_get_child(vector), layout.valueType, low, high - low);
  }
  if (layout.typeId === T.ARRAY) return count + weigh(ddb.array_vector_get_child(vector), layout.valueType, from * layout.length, count * layout.length);
  const [Items, each] = fixed(layout);
  return count * each * Items.BYTES_PER_ELEMENT;
}

/** The rows from `from` on. `withhold` leaves out what has no fixed width,
 * and a text longer than `longest` stays behind alone: the lengths that go
 * beside such a value still tell how large it is. */
export function takeColumn(vector, type, from, count, withhold = false, longest = Infinity) {
  const layout = laidOut(type), end = from + count, bits = validityOf(vector, end);
  let valid = null;
  for (let row = from; bits && row < end; row++) if (!isValid(bits, row)) { (valid ??= new Uint8Array(count).fill(1))[row - from] = 0; }
  if (TEXT.has(layout.typeId)) {
    if (withhold) return { count, valid, withheld: true };
    const raw = ddb.vector_get_data(vector, end * 16), view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
    const ends = new Uint32Array(count);
    let total = 0, over = null;
    for (let i = 0; i < count; i++) {
      const length = !valid || valid[i] ? view.getUint32((from + i) * 16, true) : 0;
      if (length > longest) (over ??= new Uint8Array(count))[i] = 1;
      ends[i] = total += length > longest ? 0 : length;
    }
    const bytes = new Uint8Array(total);
    for (let i = 0, at = 0; i < count; at = ends[i++]) {
      const length = ends[i] - at, row = (from + i) * 16;
      // Up to twelve bytes stand in the row itself; more are asked for.
      if (length) bytes.set(length <= 12 ? raw.subarray(row + 4, row + 4 + length) : ddb.vector_get_string_data(vector, from + i), at);
    }
    return { count, valid, ends, bytes, over };
  }
  if (layout.typeId === T.STRUCT) return { count, valid, children: layout.entryTypes.map((entry, i) => takeColumn(ddb.struct_vector_get_child(vector, i), entry, from, count, withhold, longest)) };
  if (layout.typeId === T.LIST) {
    if (withhold) return { count, valid, withheld: true };
    const { entries, low, high } = childRange(vector, from, count), items = new BigUint64Array(count * 2);
    for (let i = 0; i < count; i++) {
      const length = !valid || valid[i] ? entries[(from + i) * 2 + 1] : 0n;
      if (length) { items[i * 2] = entries[(from + i) * 2] - BigInt(low); items[i * 2 + 1] = length; }
    }
    return { count, valid, items, children: [takeColumn(ddb.list_vector_get_child(vector), layout.valueType, low, high - low, false, longest)] };
  }
  if (layout.typeId === T.ARRAY) return withhold ? { count, valid, withheld: true }
    : { count, valid, children: [takeColumn(ddb.array_vector_get_child(vector), layout.valueType, from * layout.length, count * layout.length, false, longest)] };
  const [Items, each] = fixed(layout), raw = ddb.vector_get_data(vector, end * each * Items.BYTES_PER_ELEMENT);
  return { count, valid, items: new Items(raw.buffer, raw.byteOffset + from * each * Items.BYTES_PER_ELEMENT, count * each) };
}
