import { mkdtempSync, rmSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DELETE as remove } from "@/app/api/users/[id]/route";
import { GET as preview } from "@/app/api/users/[id]/deletion-preview/route";
import { GET as status } from "@/app/api/users/deletions/[id]/route";
import { POST as finish } from "@/app/api/users/deletions/[id]/finish/route";
import { GET as users } from "@/app/api/users/route";
import * as compaction from "@/lib/metadata/account-compaction.mjs";
import { getAccount } from "@/lib/metadata/accounts";
import { closeMetadataDb, metadataDb } from "@/lib/metadata/db";
import { resetSecretKeyCache } from "@/lib/secrets";
import { testAccountRequest, testAccountScope } from "@/lib/test-support/accounts";
import { acceptAccountDeletion, finishAccountDeletion, pendingAccountDeletion, startAccountDeletion } from "./account-deletion";
import { admitAccountWork, type AccountWorkLease } from "./account-deletion-admission";
import * as journals from "./account-deletion-journal";
import { authenticateSession, issueSession, type AuthContext } from "./credentials";

/**
 * One rule says how a deletion stands: pending while a start or a
 * continuation has it in hand, and else in need of a retry. The list, the
 * status, the preview and a repeated call all answer by it, whatever the
 * deletion's journal last said.
 */

const scratch = process.env.DEZFIL_DATA_DIR!;
let directory: string, admin: AuthContext, lease: AccountWorkLease | null;
beforeEach(() => {
  directory = mkdtempSync(path.join(scratch, "deletion-state-"));
  vi.stubEnv("DEZFIL_DATA_DIR", directory); closeMetadataDb(); resetSecretKeyCache(); lease = null;
  for (const id of ["admin", "target"]) testAccountScope(undefined, id);
  metadataDb().exec("UPDATE accounts SET is_admin=1,last_sign_in_at='time' WHERE id='admin'; UPDATE accounts SET status='deactivated',last_sign_in_at='time' WHERE id='target'");
  admin = authenticateSession(issueSession(getAccount("admin")!, metadataDb(), Date.now()).secret)!;
});
afterEach(() => {
  lease?.release(); vi.restoreAllMocks(); closeMetadataDb(); resetSecretKeyCache(); vi.unstubAllEnvs();
  rmSync(directory, { recursive: true, force: true });
});

const at = (id: string) => ({ params: Promise.resolve({ id }) });
const request = (url: string, method = "GET", body?: unknown) => testAccountRequest(new Request(`http://instance.test${url}`, { method,
  ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) }), undefined, "admin");
const anyConfirmation = { confirm: true, confirmation: "0".repeat(64) };
async function told(id: string) {
  const listed = await (await users(request("/api/users"))).json();
  return {
    list: listed.deletions.find((entry: { id: string }) => entry.id === id)?.state,
    status: (await (await status(request(`/api/users/deletions/${id}`), at(id))).json()).state,
    preview: (await (await preview(request("/api/users/target/deletion-preview"), at("target"))).json()).state,
    repeated: (await (await remove(request("/api/users/target", "DELETE", anyConfirmation), at("target"))).json()).state,
  };
}
const everywhere = (state: string) => ({ list: state, status: state, preview: state, repeated: state });
const accept = () => acceptAccountDeletion(admin, "target", () => {});
const start = () => startAccountDeletion(admin, "target", accept);

it("is pending everywhere while it runs and while it waits for work admitted before it", async () => {
  lease = admitAccountWork(["target"]);
  const { id, work } = await start();
  expect(await told(id)).toEqual(everywhere("pending"));
  expect(await (await status(request(`/api/users/deletions/${id}`), at(id))).json()).toEqual({ id, state: "pending", admittedReads: 1 });
  lease.release();
  expect(await work).toEqual({ id, state: "completed" });
});

it("is never told as stuck between being accepted and being carried on", async () => {
  const seen = new Set<string>();
  let done = false;
  const watching = (async () => {
    while (!done) {
      const state = pendingAccountDeletion("target")?.state;
      if (state) seen.add(state);
      await Promise.resolve();
    }
  })();
  const { work } = await start();
  done = true; await watching;
  expect([...seen]).toEqual(["pending"]);
  expect(await work).toMatchObject({ state: "completed" });
});

it("needs a retry when the handing over fails, and can be finished", async () => {
  await expect(startAccountDeletion(admin, "target", () => {
    const deletion = accept(); metadataDb().exec("UPDATE accounts SET is_admin=0 WHERE id='admin'"); return deletion;
  })).rejects.toMatchObject({ code: "forbidden" });
  metadataDb().exec("UPDATE accounts SET is_admin=1 WHERE id='admin'");
  const { id, state } = journals.journalForAccount("target")!;
  expect(state).toBe("pending");
  expect(await told(id)).toEqual(everywhere("needs-retry"));
  expect(await finishAccountDeletion(admin, id)).toEqual({ id, state: "completed" });
});

it("leaves nothing in hand when the acceptance itself is refused", async () => {
  await expect(startAccountDeletion(admin, "target", () => acceptAccountDeletion(admin, "target", () => { throw new Error("refused"); }))).rejects.toThrow("refused");
  const { id } = accept();
  expect(await told(id)).toEqual(everywhere("needs-retry"));
});

it("needs a retry when it stopped and could not write that down, and is pending again once somebody finishes it", async () => {
  const write = journals.writeDeletionJournal;
  let writable = true;
  vi.spyOn(journals, "writeDeletionJournal").mockImplementation(journal => {
    if (!writable) throw Object.assign(new Error("read-only file system"), { code: "EROFS" });
    write(journal);
  });
  const { id, work } = await startAccountDeletion(admin, "target", () => { const deletion = accept(); writable = false; return deletion; });
  expect(await work).toEqual({ id, state: "needs-retry" });
  expect(journals.readDeletionJournal(id).state).toBe("pending");
  expect(await told(id)).toEqual(everywhere("needs-retry"));
  writable = true;
  const again = finishAccountDeletion(admin, id);
  expect(pendingAccountDeletion("target")).toEqual({ id, state: "pending" });
  expect(await again).toEqual({ id, state: "completed" });
});

it("runs once for two calls that start it together and for one that finishes it meanwhile", async () => {
  lease = admitAccountWork(["target"]);
  const compact = vi.spyOn(compaction, "compactMetadataStore");
  const value = await (await preview(request("/api/users/target/deletion-preview"), at("target"))).json();
  const body = { confirm: true, confirmation: value.confirmation, email: value.account.email };
  const answers = await Promise.all([1, 2].map(() => remove(request("/api/users/target", "DELETE", body), at("target"))));
  const [one, two] = await Promise.all(answers.map(answer => answer.json()));
  expect(one).toEqual({ id: expect.any(String), state: "pending" }); expect(two).toEqual(one);
  expect(await (await finish(request(`/api/users/deletions/${one.id}/finish`, "POST"), at(one.id))).json()).toEqual(one);
  const work = finishAccountDeletion(admin, one.id);
  lease.release();
  expect(await work).toEqual({ id: one.id, state: "completed" });
  expect(compact).toHaveBeenCalledOnce();
});

it("needs a retry after a restart, which carries nothing on by itself", async () => {
  const { id } = accept();
  closeMetadataDb(); journals.discoverAccountDeletions(metadataDb());
  expect(await told(id)).toEqual(everywhere("needs-retry"));
  expect(metadataDb().prepare("SELECT status FROM accounts WHERE id='target'").get()).toEqual({ status: "deleting" });
});

it.each([[null, true], ["time", false]] as const)("lists whether an invitation is what goes (last sign-in %s)", async (seen, invited) => {
  metadataDb().prepare("UPDATE accounts SET last_sign_in_at=? WHERE id='target'").run(seen);
  const { id } = accept();
  expect((await (await users(request("/api/users"))).json()).deletions).toEqual([{ id, state: "needs-retry", invited,
    account: { id: "target", name: "target", email: "target@example.test", isAdmin: false } }]);
});
