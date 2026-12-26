import { ApiError } from "@/lib/api/errors";
import { serverAdvice } from "@/lib/settings/remedy";
import type { ByteBudget } from "./result-budget";

/** The refusal of a layer answer over Bytes drawn per layer. The value is
 * deployment-controlled, so the remedy names its variable to a
 * person who runs the server. */
export function renderBytesExceeded(limit: number): ApiError {
  return new ApiError(
    "render_bytes_exceeded",
    `This layer's answer is larger than ${limit.toLocaleString("en-US")} bytes, the limit for one layer drawn in the map. ` +
      `Filter or aggregate it, or ${serverAdvice("raise DEZFIL_RENDER_CAP_BYTES and restart")}.`,
    422,
  );
}

/**
 * Bytes drawn per layer, charged while a layer answer is read and built:
 * every byte of the complete uncompressed UTF-8 JSON the answer serializes
 * to, its envelope included, counts exactly once. Equality is admitted. A
 * charge over the limit refuses before the value it measures is converted,
 * so a refusal never follows a complete construction. There is no separate
 * per-value ceiling.
 */
export class RenderBudget implements ByteBudget {
  private used = 0;
  constructor(readonly limit: number) {}

  take(bytes: number): void {
    if (!Number.isSafeInteger(bytes) || bytes < 0 || bytes > this.limit - this.used) {
      throw renderBytesExceeded(this.limit);
    }
    this.used += bytes;
  }

  /** Refuses, as `take` would, when `bytes` more would pass the limit, and
   * charges nothing: for a text converted before the length it serializes
   * to is known, which must fit what is left before it is converted. */
  admit(bytes: number): void {
    if (!Number.isSafeInteger(bytes) || bytes < 0 || bytes > this.limit - this.used) {
      throw renderBytesExceeded(this.limit);
    }
  }

  /** What a reader under this budget says of a failure: a value that stayed
   * in the engine for its size is over this limit, whatever it is called
   * elsewhere. */
  refusal(error: unknown): unknown {
    return error instanceof ApiError && error.code === "query_result_too_large" ? renderBytesExceeded(this.limit) : error;
  }

  /** The bytes admitted so far. */
  get spent(): number {
    return this.used;
  }
}
