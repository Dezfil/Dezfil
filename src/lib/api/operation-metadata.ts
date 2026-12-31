import type { ErrorCode } from "./errors";
/** Product effects are declared by each operation, never inferred from HTTP.
 * Derived caches and metadata clocks belong to their owning product resource.
 */
export type ProductResource =
  | "maps" | "layers" | "tables" | "publications" | "recipes" | "runs"
  | "projects" | "connections" | "palettes" | "accounts" | "settings" | "caches" | "basemaps" | "templates" | "assistant";

export interface ResourceWrite {
  resource: ProductResource;
  /** A stable identity in the submitted arguments, when already known. */
  argument?: string;
  /** Dot paths in the operation's response; * traverses an array.
   * Several paths cover single-object and multi-table import envelopes. */
  result?: string | readonly string[];
  /** The affected collection when no narrower target can be established. */
  collection: true;
}
export interface OperationEffects {
  readOnly: boolean;
  writes: ResourceWrite[];
  /** Boolean true asks for a plan/dry run and has no product effects. */
  planningArgument?: string;
  /** The operation's route records map history steps under the request's
   * change group: only such a write qualifies for the record's history
   * association. Undo, redo and a map's deletion write no step under the
   * group and declare nothing. */
  history?: true;
  /** The operation makes one history step of its own, outside any group, and
   * its answer's `historyStep` names it: a drawn shape. */
  historyStep?: true;
  /** Read-only here, but the operation sends a request outside this
   * server (a service's Test, the template catalogue's refresh): the SQL
   * and workflow assistants' read-only policy refuses it. Whether the
   * embedded assistant asks first is the operation's own confirm. */
  reachesOutside?: true;
  /** Where the caller gives an address this operation sends a request to.
   * Nothing goes to an address nobody agreed to: an assistant's call that
   * gives one waits for the person, the address in the question, and an MCP
   * listing does not call the operation a plain read. A test finds the
   * inputs that hold one by their names (`url`, `host` and their like); one
   * under another name is for whoever adds it to declare. */
  givenAddress?: GivenAddress;
  /** Never offered to or admitted by the in-app assistant, on any page: the
   * operation holds a person's secret, which must not enter a model
   * conversation through this server. MCP clients and scripts keep it. */
  keptFromAssistant?: true;
}
export interface GivenAddress {
  /** `web` is one address as text. `database` is a connection string, the
   * separate connection fields, or both, the fields winning, over the saved
   * connection the confirmation's subject reads. `services` are the
   * addresses an instance keeps for its services, each shown as its scheme
   * and host, since a key can be part of one. */
  kind: "web" | "database" | "services";
  /** The arguments that can hold it, as dot paths. */
  arguments: readonly string[];
}
/** The list that holds a subject's others, read as the person who is asked. */
export interface SubjectPeers {
  /** The documented read; `{key}` is filled from the subject. */
  path: string;
  /** Where the list is in it; empty when the response itself is the list.
   * Its entries carry `id` and `name`. */
  collection: string;
  /** Where an entry has its name, when that is not `name`. */
  entry?: string;
  /** The thing that holds the subject and its others: its id in the subject,
   * its name in the read above, and the list of its own others. */
  of?: { id: string; name: string; peers: Omit<SubjectPeers, "of"> };
}
export interface ConfirmationWords {
  /** Contains {target}, replaced with the resolved name and stable identity,
   * {address}, replaced with the address the call gives, or {host}, with
   * that address's host alone. */
  target: string;
  /** The word on the button that approves, saying what it does ("Publish
   * map"), so that nobody agrees to an action by a button that fits any. */
  button: string;
  consequence: string;
  subject: {
    /** Null confirms the submitted identity without reading its content. */
    path: string | null;
    argument: string;
    name: string;
    /** A list read locates the subject by this identity field.
     * Empty collection path means the response itself is an array. */
    collection?: string;
    identity?: string;
    /** The documented read that takes every address the action itself takes,
     * where the list knows one alone: asked when the list has no such entry.
     * Its answer is the subject, and the name in it is no other one's. */
    otherwise?: string;
    /** Where the others of its kind are listed. With it, `{target}` is the
     * name alone while no other one the person can open reads the same, and a
     * thing inside another one names that one too when it was asked about from
     * elsewhere. Without it, or when the list proves nothing, the id stands
     * beside the name. */
    peers?: SubjectPeers;
    /** An argument the call may leave out, which the confirmation binds:
     * completed from the subject read (its value at `path`) before the call
     * waits for its answer, so what the words name is what runs. `{<argument>}`
     * in the words reads the bound value. A read that answers with no value
     * there refuses the call unasked: with `absent`'s code (409) when the
     * operation declares one. */
    binds?: { argument: string; path: string; absent?: ErrorCode };
    /** Words read from the subject: `{<key>}` in the words becomes the value
     * at `path` (a byte count, when `bytes`, in KB, MB or GB). Read only
     * when the subject describes the bound value (and, with `of`, when its
     * value at `of` is the bound value too); else `fallback`. */
    facts?: Record<string, { path: string; bytes?: true; of?: string; fallback: string }>;
  };
}
/** The pages the in-product assistant runs on. */
export type AssistantPage = "builder" | "sql" | "workflow";
/** What the assistant's record says about a call to this operation (spec
 * item 3): the verb of its line, with `{subject}` for the subject's name
 * or identity and `{arg.key}` for an argument's value, and where the
 * subject is found. Declared on every assistant-callable operation; the
 * effects stay the only authority for mutations and admission. */
export interface OperationDisplay {
  verb: string;
  /** The verb for a call whose planning argument is true, which starts
   * nothing; required where the effects declare a planning argument. */
  planningVerb?: string;
  subject?: {
    resource: ProductResource;
    /** The argument holding the subject's identity, when the call names it. */
    argument?: string;
    /** Dot path in the response holding the identity, for a created subject. */
    result?: string;
    /** Dot paths in the response, then the arguments, holding a display name. */
    name?: string | readonly string[];
  };
}
export const READ_ONLY: OperationEffects = { readOnly: true, writes: [] };
export function keptFromAssistant(effects: OperationEffects): OperationEffects {
  return { ...effects, keptFromAssistant: true };
}
/** Changes nothing here, and reaches outside this server to do it. */
export const REACHES_OUTSIDE: OperationEffects = { readOnly: true, writes: [], reachesOutside: true };
/** An operation that sends a request to an address its caller gives. */
export function toGivenAddress(effects: OperationEffects, kind: GivenAddress["kind"], ...args: string[]): OperationEffects {
  return { ...effects, givenAddress: { kind, arguments: args } };
}
export function writes(...resources: ResourceWrite[]): OperationEffects {
  return { readOnly: false, writes: resources };
}
export function resource(
  kind: ProductResource,
  argument?: string,
  result?: string | readonly string[],
): ResourceWrite {
  return { resource: kind, collection: true, ...(argument ? { argument } : {}), ...(result ? { result } : {}) };
}
export function planning(argument: string, effects: OperationEffects): OperationEffects {
  return { ...effects, planningArgument: argument };
}
/** A write that makes one history step of its own and answers with it. */
export function stepped(effects: OperationEffects): OperationEffects {
  return { ...effects, historyStep: true };
}
/** A write whose route records history steps under the change group. */
export function recorded(effects: OperationEffects): OperationEffects {
  return { ...effects, history: true };
}
