import { serverUnreachable } from "../../failure-copy";

/** What the publish panel calls the fields that go out with a map, once it is
 * published and before. */
export const fieldsHeading = (published: boolean): string => `Fields readers ${published ? "can" : "will"} see`;

/** Where the server could not be asked for them. */
export const fieldsUnread = (published: boolean): string => `The fields readers ${published ? "can" : "will"} see couldn’t be loaded.`;

/** Under the tick of a field whose change did not reach the server. */
export const FIELDS_NOT_SAVED = serverUnreachable("save this change");

/** The same where the server cannot be asked what became of it either. */
export const FIELDS_NOT_KNOWN = "The connection was lost. It is not known whether this change was saved.";
