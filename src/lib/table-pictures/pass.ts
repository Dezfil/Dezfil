import { randomBytes } from "node:crypto";
import type { Database } from "better-sqlite3";
import { delegatedWorkKey } from "@/lib/auth/account-deletion-work";
import { AuthError } from "@/lib/auth/errors";
import { isAnonymousAsset } from "@/lib/auth/public-assets";
import { metadataDb } from "@/lib/metadata/db";
import { PICTURE_WORK_HEADER } from "@/lib/pictures/credential";

/**
 * What the server's own browser opens a table's picture page with. It opens
 * that one page, which is handed its shapes and holds no data, and the files
 * every page needs. No read of the API takes it, not the table's own either:
 * the header it travels in is refused there for anything but a map's picture.
 */
const PREFIX = "dz_table_picture_";
/** What a pass is for: the table as it is now. */
export interface PicturedTable { id: string; ownerId: string; file: string }
interface Pass extends PicturedTable { expiresAt: number }

// Shared by the bundles the server is split into. Only a hash is held, and
// nothing outlives the process.
const key = Symbol.for("dezfil.table-picture-passes");
const host = process as typeof process & { [key]?: Map<string, Pass> };
const passes = host[key] ??= new Map<string, Pass>();

const refused = () => new AuthError("authentication_required", "Sign in to continue.", 401);

/** Whether the table is still there, with the same data and the same owner,
 * whose account is active. */
export function tableStands({ id, ownerId, file }: PicturedTable, db: Database = metadataDb()): boolean {
  return !!db.prepare(`SELECT 1 FROM data_tables t JOIN accounts a ON a.id = t.owner_id
    WHERE t.id = ? AND t.owner_id = ? AND t.file = ? AND a.status = 'active'`).get(id, ownerId, file);
}

export const tablePicturePage = (id: string): string => `/render/table/${encodeURIComponent(id)}`;

/** Made by the picture service alone, for one attempt. */
export function issueTablePass({ id, ownerId, file }: PicturedTable, expiresAt: number): string {
  const secret = PREFIX + randomBytes(32).toString("hex");
  passes.set(delegatedWorkKey(secret), { id, ownerId, file, expiresAt });
  return secret;
}
export function revokeTablePass(secret: string): void { passes.delete(delegatedWorkKey(secret)); }
export const isTablePass = (secret: string): boolean => secret.startsWith(PREFIX);

/** The pass's table while it stands; refused otherwise. */
export function requireTablePass(secret: string, db: Database = metadataDb(), now = Date.now()): PicturedTable {
  const pass = passes.get(delegatedWorkKey(secret));
  if (!isTablePass(secret) || !pass || pass.expiresAt <= now || !tableStands(pass, db)) throw refused();
  return pass;
}

/** Whether a request comes with a table's pass, admitted; one that comes with
 * it for anything else than its own page is refused here. */
export function admitTablePass(request: Request, db: Database = metadataDb(), now = Date.now()): boolean {
  const secret = request.headers.get(PICTURE_WORK_HEADER);
  if (secret === null || !isTablePass(secret)) return false;
  const { id } = requireTablePass(secret, db, now), { pathname } = new URL(request.url);
  const reads = request.method === "GET" || request.method === "HEAD";
  if (!reads || (pathname !== tablePicturePage(id) && !isAnonymousAsset(pathname, request.method, process.env.NODE_ENV === "development"))) throw refused();
  return true;
}

/** The passes in force, for the proof that none is left behind. */
export const tablePassesForTests = (): string[] => [...passes.values()].map((pass) => pass.id);
