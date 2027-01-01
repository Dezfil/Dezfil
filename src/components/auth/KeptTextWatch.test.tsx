import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { installStores, readable } from "../testing/browser-store";
import { mountForm } from "../testing/field-host";
import { KeptTextWatch } from "./KeptTextWatch";
import { ACCOUNT_STORAGE_KEY, closePrivateState, openPrivateState, SESSION_STORAGE_KEY } from "./private-state";
import { keepTyped } from "./typed-text";

/**
 * A page that nobody signs in for has no guard. Text typed in a map in the same
 * tab before leaves it all the same once the session is over.
 */

const SECRET = "nobody else reads this";
let form: ReturnType<typeof mountForm>;
let all: Storage, tab: Storage;
beforeEach(() => {
  ({ all, tab } = installStores());
  form = mountForm();
  openPrivateState("alice", "first");
  keepTyped(["map", "query", ""], () => SECRET, true);
  closePrivateState(false);
});
afterEach(() => { form.unmount(); closePrivateState(); vi.unstubAllGlobals(); });
const say = (event: object) => form.document.defaultView!.dispatchEvent(event as never);

it("leaves the text of a session that goes on", async () => {
  await form.render(<KeptTextWatch />);
  say({ type: "storage", key: ACCOUNT_STORAGE_KEY });
  say({ type: "pageshow", persisted: true });
  expect(readable(tab)).toContain(SECRET);
});

it("takes it away where the session was over before the page came", async () => {
  all.removeItem(SESSION_STORAGE_KEY);
  await form.render(<KeptTextWatch />);
  expect(readable(tab)).toBe("dezfil:tab-account=alice");
});

it.each([
  ["another tab ends the session", { type: "storage", key: SESSION_STORAGE_KEY }], ["the store they share is emptied", { type: "storage", key: null }],
  ["the browser shows the page again after that", { type: "pageshow", persisted: true }],
])("takes it away as %s", async (_, event) => {
  await form.render(<KeptTextWatch />);
  all.clear();
  expect(readable(tab)).toContain(SECRET);
  say(event);
  expect(readable(tab)).not.toContain(SECRET);
});
