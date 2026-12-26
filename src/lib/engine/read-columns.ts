import * as duckdb from "@duckdb/node-api";
import { DuckDBTypeId as T, type DuckDBType, type DuckDBVector, type Json } from "@duckdb/node-api";
import { QueryResultTooLarge } from "@/lib/api/errors";

/**
 * The columns that `columns.mjs` sent, as the vectors the client library
 * makes of a result of its own: its classes for numbers, times and nested
 * values, and classes of ours for text, which it can only follow by pointers
 * into the engine's memory.
 */

export interface SentColumn {
  count: number;
  /** One byte per value, 0 for NULL; null when there is no NULL. */
  valid: Uint8Array | null;
  items?: ArrayBufferView;
  /** Text: where each value ends in `bytes`. */
  ends?: Uint32Array;
  bytes?: Uint8Array;
  /** Text: one byte per value, 1 where it was too long to be sent. */
  over?: Uint8Array | null;
  children?: SentColumn[];
  /** The values stayed in the engine: they are over every ceiling. */
  withheld?: true;
}

/** Which values are NULL, answered as the library's own answers it. */
class Validity {
  constructor(private readonly valid: Uint8Array | null, private readonly from = 0) {}
  itemValid(index: number): boolean { return this.valid === null || this.valid[this.from + index] !== 0; }
  slice(offset: number): Validity { return new Validity(this.valid, this.from + offset); }
}

/** Text, bytes and what else the engine keeps behind a pointer. */
export class SentText extends duckdb.DuckDBVector<duckdb.DuckDBValue> {
  constructor(private readonly kind: DuckDBType, private readonly sent: SentColumn, private readonly from = 0, private readonly length = sent.count) { super(); }
  get type(): DuckDBType { return this.kind; }
  get itemCount(): number { return this.length; }
  /** The value's bytes, a view on what was sent. The library's variant
   * reader asks for them by this name. */
  getItemBytes(index: number): Uint8Array | null {
    if (this.sent.withheld) throw new QueryResultTooLarge();
    const at = this.from + index;
    if (this.sent.valid !== null && !this.sent.valid[at]) return null;
    if (this.sent.over?.[at]) throw new QueryResultTooLarge();
    const { ends, bytes } = this.sent as Required<SentColumn>;
    return bytes.subarray(at ? ends[at - 1] : 0, ends[at]);
  }
  getItem(index: number): duckdb.DuckDBValue {
    const bytes = this.getItemBytes(index);
    if (bytes === null) return null;
    switch (this.kind.typeId) {
      case T.VARCHAR: {
        const text = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("utf8");
        // The library's own reading leaves out a byte order mark.
        return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
      }
      case T.BIT: return new duckdb.DuckDBBitValue(Buffer.from(bytes));
      case T.BIGNUM: return bignum(bytes);
      case T.GEOMETRY: return new duckdb.DuckDBGeometryValue(Buffer.from(bytes));
      default: return new duckdb.DuckDBBlobValue(Buffer.from(bytes));
    }
  }
  slice(offset: number, length: number): SentText { return new SentText(this.kind, this.sent, this.from + offset, length); }
  setItem(): void { throw new Error("A result is read only."); }
  flush(): void { throw new Error("A result is read only."); }
}

/** A whole number of any size: three bytes for sign and length, then its
 * digits from the largest on, all bits turned round below zero. */
function bignum(bytes: Uint8Array): bigint {
  const positive = (bytes[0] & 0x80) !== 0;
  let digits = "";
  for (const byte of bytes.subarray(3)) digits += (positive ? byte : byte ^ 0xff).toString(16).padStart(2, "0");
  const value = BigInt(`0x${digits || "0"}`);
  return positive ? value : -value;
}

/** A list or an array whose values stayed in the engine. */
class Withheld extends duckdb.DuckDBVector<duckdb.DuckDBValue> {
  constructor(private readonly kind: DuckDBType, private readonly sent: SentColumn) { super(); }
  get type(): DuckDBType { return this.kind; }
  get itemCount(): number { return this.sent.count; }
  private refuse(): never { throw new QueryResultTooLarge(); }
  getItem(): duckdb.DuckDBValue { return this.refuse(); }
  getEntryLength(): number { return this.refuse(); }
  getEntryOffset(): number { return this.refuse(); }
  get childVector(): DuckDBVector { return this.refuse(); }
  slice(): this { return this; }
  setItem(): void { this.refuse(); }
  flush(): void { this.refuse(); }
}

type Built = new (...args: never[]) => DuckDBVector;
const build = (made: unknown, ...args: unknown[]) => new (made as Built)(...args as never[]);
/** Classes made from their items, and those made from a view on the bytes. */
const FROM_ITEMS: Partial<Record<T, unknown>> = {
  [T.TINYINT]: duckdb.DuckDBTinyIntVector, [T.UTINYINT]: duckdb.DuckDBUTinyIntVector, [T.SMALLINT]: duckdb.DuckDBSmallIntVector,
  [T.USMALLINT]: duckdb.DuckDBUSmallIntVector, [T.INTEGER]: duckdb.DuckDBIntegerVector, [T.UINTEGER]: duckdb.DuckDBUIntegerVector,
  [T.BIGINT]: duckdb.DuckDBBigIntVector, [T.UBIGINT]: duckdb.DuckDBUBigIntVector, [T.FLOAT]: duckdb.DuckDBFloatVector,
  [T.DOUBLE]: duckdb.DuckDBDoubleVector, [T.DATE]: duckdb.DuckDBDateVector, [T.TIME]: duckdb.DuckDBTimeVector,
  [T.TIME_NS]: duckdb.DuckDBTimeNSVector, [T.TIME_TZ]: duckdb.DuckDBTimeTZVector, [T.TIMESTAMP]: duckdb.DuckDBTimestampVector,
  [T.TIMESTAMP_S]: duckdb.DuckDBTimestampSecondsVector, [T.TIMESTAMP_MS]: duckdb.DuckDBTimestampMillisecondsVector,
  [T.TIMESTAMP_NS]: duckdb.DuckDBTimestampNanosecondsVector, [T.TIMESTAMP_TZ]: duckdb.DuckDBTimestampTZVector,
};
const FROM_BYTES: Partial<Record<T, unknown>> = {
  [T.BOOLEAN]: duckdb.DuckDBBooleanVector, [T.HUGEINT]: duckdb.DuckDBHugeIntVector, [T.UHUGEINT]: duckdb.DuckDBUHugeIntVector,
  [T.UUID]: duckdb.DuckDBUUIDVector, [T.INTERVAL]: duckdb.DuckDBIntervalVector,
};
const VARIANT = duckdb.STRUCT({
  keys: duckdb.LIST(duckdb.VARCHAR),
  children: duckdb.LIST(duckdb.STRUCT({ keys_index: duckdb.UINTEGER, values_index: duckdb.UINTEGER })),
  values: duckdb.LIST(duckdb.STRUCT({ type_id: duckdb.UTINYINT, byte_offset: duckdb.UINTEGER })),
  data: duckdb.BLOB,
});

export function readColumn(sent: SentColumn, type: DuckDBType): DuckDBVector {
  const valid = new Validity(sent.valid), { count, children = [] } = sent;
  const view = () => new DataView(sent.items!.buffer, sent.items!.byteOffset, sent.items!.byteLength);
  const struct = (as: duckdb.DuckDBStructType) => build(duckdb.DuckDBStructVector, as, count, children.map((child, i) => readColumn(child, as.entryTypes[i])), valid, null);
  const list = (as: duckdb.DuckDBListType) => sent.withheld ? new Withheld(as, sent)
    : build(duckdb.DuckDBListVector, null, as, sent.items, valid, null, readColumn(children[0], as.valueType), 0, count);
  switch (type.typeId) {
    case T.VARCHAR: case T.BLOB: case T.BIT: case T.BIGNUM: case T.GEOMETRY: return new SentText(type, sent);
    case T.STRUCT: return struct(type);
    case T.LIST: return list(type);
    case T.ARRAY: return sent.withheld ? new Withheld(type, sent) : build(duckdb.DuckDBArrayVector, type, valid, null, readColumn(children[0], type.valueType), count);
    case T.MAP: {
      const entries = list(duckdb.LIST(new duckdb.DuckDBStructType(["key", "value"], [type.keyType, type.valueType])));
      return sent.withheld ? new Withheld(type, sent) : build(duckdb.DuckDBMapVector, type, entries);
    }
    case T.UNION: return build(duckdb.DuckDBUnionVector, type, struct(new duckdb.DuckDBStructType(["tag", ...type.memberTags], [duckdb.UTINYINT, ...type.memberTypes])));
    case T.VARIANT: return children.some((child) => child.withheld) ? new Withheld(type, sent) : build(duckdb.DuckDBVariantVector, struct(VARIANT));
    case T.DECIMAL: return build(type.width <= 4 ? duckdb.DuckDBDecimal16Vector : type.width <= 9 ? duckdb.DuckDBDecimal32Vector
      : type.width <= 18 ? duckdb.DuckDBDecimal64Vector : duckdb.DuckDBDecimal128Vector, type, view(), valid, null, count);
    case T.ENUM: return build(type.internalTypeId === T.UTINYINT ? duckdb.DuckDBEnum8Vector
      : type.internalTypeId === T.USMALLINT ? duckdb.DuckDBEnum16Vector : duckdb.DuckDBEnum32Vector, type, sent.items, valid, null);
  }
  if (FROM_BYTES[type.typeId]) return build(FROM_BYTES[type.typeId], view(), valid, null, count);
  if (FROM_ITEMS[type.typeId]) return build(FROM_ITEMS[type.typeId], sent.items, valid, null);
  throw new Error(`A column of type ${type} cannot be read.`);
}

/** The types with nothing to them but their name, by that name's number. */
const PLAIN = new Map<number, { create(alias?: string): DuckDBType }>();
for (const made of Object.values(duckdb) as unknown[]) {
  const plain = made as { name?: string; instance?: DuckDBType; create?(alias?: string): DuckDBType };
  if (typeof made === "function" && /^DuckDB\w+Type$/.test(plain.name ?? "") && plain.instance && plain.create) PLAIN.set(plain.instance.typeId, plain as never);
}

/** A type as the library's own `toJson` wrote it. */
export function readType(json: Json): DuckDBType {
  const { typeId, alias, ...of } = json as { typeId: T; alias?: string } & Record<string, never>;
  const all = (types: Json[]) => types.map(readType);
  switch (typeId) {
    case T.DECIMAL: return new duckdb.DuckDBDecimalType(of.width, of.scale, alias);
    case T.ENUM: return new duckdb.DuckDBEnumType(of.values, of.internalTypeId, alias);
    case T.LIST: return new duckdb.DuckDBListType(readType(of.valueType), alias);
    case T.ARRAY: return new duckdb.DuckDBArrayType(readType(of.valueType), of.length, alias);
    case T.STRUCT: return new duckdb.DuckDBStructType(of.entryNames, all(of.entryTypes), alias);
    case T.MAP: return new duckdb.DuckDBMapType(readType(of.keyType), readType(of.valueType), alias);
    case T.UNION: return new duckdb.DuckDBUnionType(of.memberTags, all(of.memberTypes), alias);
    case T.GEOMETRY: return duckdb.DuckDBGeometryType.create(alias, of.crs);
  }
  const plain = PLAIN.get(typeId);
  if (!plain) throw new Error(`Type ${typeId} is not known.`);
  return plain.create(alias);
}
