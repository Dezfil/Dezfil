import { ApiError } from "@/lib/api/errors";
import { isEngineEnded } from "@/lib/engine/remote";
import { isTrustedOperationRefusal } from "@/lib/trusted-operation";
import type { PgConnection } from "@/lib/metadata/connections";
import { CERTIFICATE_FAILURE } from "./certificate-failure";

/**
 * What the engine says of a database it is attached to. Its words may repeat
 * the connection string, the password in it: on attaching, and later too, when
 * it opens another connection for a read. So they leave the source's work only
 * inside a `SourceEngineError`, which no log and no answer prints, and are
 * read here to tell the cause.
 */
export class SourceEngineError extends Error {
  readonly #words: string;
  constructor(error: unknown) {
    super("The engine could not read the attached database.");
    this.name = "SourceEngineError";
    this.#words = error instanceof Error ? error.message : String(error);
  }
  static words(error: unknown): string {
    return error instanceof SourceEngineError ? error.#words : error instanceof Error ? error.message : "";
  }
}

/** An engine's error as it may travel. What this server has worded itself, and
 * the end of the engine's process, say nothing of the database. */
export function withoutWords(error: unknown): unknown {
  return isTrustedOperationRefusal(error) || isEngineEnded(error) || error instanceof SourceEngineError ? error : new SourceEngineError(error);
}

/** The database's own words. The engine repeats the statement around them,
 * where a table or a filter may have any words; the database's stand in the
 * line behind its mark. */
export function databaseSaid(error: unknown): string {
  const message = SourceEngineError.words(error);
  return ([...message.matchAll(/\b(?:ERROR|FATAL|PANIC):\s*([^\n]*)/g)].at(-1)?.[1] ?? message).replace(/"[^"\n]*"/g, "");
}

/** What a log may say of a cause: words the database always writes the same
 * way, and never what stands around them. */
const PLAIN = /permission denied|syntax error|does not exist|invalid input syntax|must be type boolean|division by zero|out of range|out of memory|invalid memory alloc request size|no space left|invalid geometry|conflict with recovery/i;
export const plainCause = (said: string): string => PLAIN.exec(said)?.[0].toLowerCase() ?? "not a cause that is known here";

/** Why a database could not be reached, in this server's words alone. */
export function connectionRefusal(error: unknown, target: Pick<PgConnection, "sslVerify">): ApiError {
  const message = SourceEngineError.words(error);
  const friendly = target.sslVerify && /certificate verify failed|does not match host name/i.test(message)
    ? CERTIFICATE_FAILURE
    : /password authentication|authentication failed/i.test(message)
    ? "Authentication failed. Check the username and password."
    : /database .* does not exist/i.test(message)
      ? "The database does not exist on that server."
      : /timeout|timed out|could not connect|connection refused|no route|could not translate/i.test(
            message,
          )
        ? "The server is unreachable. Check host, port, and network."
        : "The connection failed while accessing the source.";
  return new ApiError("connection_failed", friendly, 502);
}

/** The same for a read of an attached database that nothing else explains to
 * the person. The log names the cause where it can be told. */
export function readRefusal(error: unknown, target: Pick<PgConnection, "sslVerify">): unknown {
  if (!(error instanceof SourceEngineError)) return error;
  console.error(`[postgis] an attached database could not be read: ${plainCause(databaseSaid(error))}`);
  return connectionRefusal(error, target);
}
