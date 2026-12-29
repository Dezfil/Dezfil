import { expect, it } from "vitest";
import { fieldsHeading, fieldsUnread } from "./fields-words";

it.each([
  [true, "Fields readers can see", "The fields readers can see couldn’t be loaded."],
  [false, "Fields readers will see", "The fields readers will see couldn’t be loaded."],
])("says whose eyes the fields are for, published %s", (published, heading, unread) => {
  expect([fieldsHeading(published), fieldsUnread(published)]).toEqual([heading, unread]);
});
