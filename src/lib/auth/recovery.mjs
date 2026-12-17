import { issueLink, revokeSignInCredentials } from "./link-issuance.mjs";
import { openRecoveryStore, recoveryOrigin, validateRecoveryStore, selectRecoveryAdmin,
  recoveryFailure, recoveryWaitRemaining, RECOVERY_BUSY_TIMEOUT_MS, RecoveryError } from "./recovery-store.mjs";

export const RECOVERY_LIFETIME_MS = 15 * 60 * 1000;

/** Recovery is standalone ESM. Refuse even a half configuration before
 * opening a store, just as startup refuses to serve a half configuration. */
export function refuseExternalSignIn() {
  if (process.env.DEZFIL_EXTERNAL_SIGN_IN_KEYS?.trim() || process.env.DEZFIL_EXTERNAL_SIGN_IN_AUDIENCE?.trim()) {
    throw new RecoveryError("This instance signs people in through its sign-in service. Passwords and sign-in links are unavailable.");
  }
}

/** The active admins' emails, in the order recovery would consider them,
 * read without writing anything. The command offers them as a choice. */
export function recoveryAdmins({ dataDir }) {
  refuseExternalSignIn();
  const db = openRecoveryStore(dataDir);
  try {
    return db.prepare("SELECT email FROM accounts WHERE is_admin = 1 AND status = 'active' ORDER BY id").all().map(row => row.email);
  } catch (error) { throw recoveryFailure(error); }
  finally { db.close(); }
}

export function recoverAdmin({ dataDir, origin, email }, now) {
  refuseExternalSignIn();
  const instanceOrigin = recoveryOrigin(origin);
  const deadline = performance.now() + RECOVERY_BUSY_TIMEOUT_MS;
  const db = openRecoveryStore(dataDir, deadline);
  try {
    // Opening and acquiring the write lock share one contention budget.
    db.pragma(`busy_timeout = ${recoveryWaitRemaining(deadline)}`);
    return db.transaction(() => {
      validateRecoveryStore(db);
      const account = selectRecoveryAdmin(db, email);
      const at = now ?? Date.now();
      revokeSignInCredentials(account.id, db, at, { revokeTokens: true });
      const link = issueLink(account.id, "reset", db, at, RECOVERY_LIFETIME_MS);
      return { account, expiresAt: link.expiresAt,
        url: `${instanceOrigin}/accept#secret=${encodeURIComponent(link.secret)}` };
    }).immediate();
  } catch (error) { throw recoveryFailure(error); }
  finally { db.close(); }
}
