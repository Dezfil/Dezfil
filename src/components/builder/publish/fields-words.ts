/** What the publish panel calls the fields that go out with a map, once it is
 * published and before. */
export const fieldsHeading = (published: boolean): string => `Fields readers ${published ? "can" : "will"} see`;

/** Where the server could not be asked for them. */
export const fieldsUnread = (published: boolean): string => `The fields readers ${published ? "can" : "will"} see couldn’t be loaded.`;
