import { SETTING_CATALOGUE } from "@/lib/settings/catalogue";
import { addressOrigin } from "@/lib/settings/disclosure";
import { buildTools, type ToolDef } from "@/lib/tools/tools";

/**
 * A call's arguments as the record keeps them.
 *
 * A service address given to the assistant may carry a key in its user
 * information, path or query. The call itself goes out with what was given;
 * everything the server forms about the call afterwards (its event, the
 * pending receipt, the settled confirmation, the confirmation's words and
 * the record's line) holds the address as scheme and host alone. Which
 * arguments are addresses is the settings catalogue's word: every key it
 * writes with the address kind. A value there that is not text (a list, an
 * object, a number) is recorded as not an address, whatever it holds: the
 * call reaches the record before the operation refuses it.
 *
 * What an operation takes and never gives back, such as a database's
 * password and the connection string that can hold it, is recorded as given
 * and no more. Which arguments these are is the API description's word:
 * every one it declares write-only. For such an operation an argument it
 * does not declare counts as one too, since it may be the same under another
 * name; and for a name no operation has, every write-only argument there is.
 *
 * The conversation, what the person and the model wrote, is theirs and is
 * not touched here.
 */

const ADDRESS_KEYS: ReadonlySet<string> = new Set(
  SETTING_CATALOGUE.filter(definition => definition.write?.kind === "address").map(definition => definition.key),
);

/** What stands for a value given as an address that is not one. */
const NOT_AN_ADDRESS = "not an address";

/** What stands for a value that is not shown. */
export const GIVEN = "given, not shown";

const writeOnly = (tool: Pick<ToolDef, "inputSchema">): string[] =>
  Object.entries(tool.inputSchema.properties).filter(([, schema]) => (schema as { writeOnly?: unknown } | null)?.writeOnly === true).map(([key]) => key);

/** Whether an argument of a call is one its operation never gives back. */
function secrets(tool: Pick<ToolDef, "inputSchema"> | undefined): (key: string) => boolean {
  const named = tool ? writeOnly(tool) : buildTools().flatMap(writeOnly);
  if (!tool || named.length === 0) return (key) => named.includes(key);
  return (key) => named.includes(key) || !Object.hasOwn(tool.inputSchema.properties, key);
}

export function recordedArguments(args: Record<string, unknown>, tool: Pick<ToolDef, "inputSchema"> | undefined): Record<string, unknown> {
  let recorded: Record<string, unknown> | null = null;
  const secret = secrets(tool);
  for (const [key, value] of Object.entries(args)) {
    // Nothing given, or an empty text (which clears), holds neither.
    if (value === null || value === undefined || (typeof value === "string" && value.trim() === "")) continue;
    const hidden = secret(key);
    if (!hidden && !ADDRESS_KEYS.has(key)) continue;
    recorded ??= { ...args };
    recorded[key] = hidden ? GIVEN : (typeof value === "string" ? addressOrigin(value) : null) ?? NOT_AN_ADDRESS;
  }
  return recorded ?? args;
}
