#!/usr/bin/env node
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
import { recoverAdmin, recoveryAdmins, refuseExternalSignIn } from "../src/lib/auth/recovery.mjs";
import { RecoveryError, recoveryFailure } from "../src/lib/auth/recovery-store.mjs";

const usage = [
  "Usage: reset-password [--email ADMIN_EMAIL] [--origin HTTP_OR_HTTPS_ORIGIN] [--data-dir DIRECTORY]",
  "In a checkout: npm run admin:recover -- [the same options]",
  "Run it in a terminal: docker exec -it dezfil reset-password. Without --origin it asks for the address people open Dezfil at,",
  "and for the admin when there are several. Left out, the data directory is DEZFIL_DATA_DIR.",
].join("\n");

/** @param {string[]} args @param {Record<string, string | undefined>} env */
function argumentsForRecovery(args, env) {
  /** @type {{ dataDir?: string; origin?: string; email?: string }} */
  const options = {};
  /** @type {Record<string, "dataDir" | "origin" | "email">} */
  const names = { "--data-dir": "dataDir", "--origin": "origin", "--email": "email" };
  for (let i = 0; i < args.length; i += 2) {
    const name = names[args[i]], value = args[i + 1];
    if (!name || Object.hasOwn(options, name) || !value || value.startsWith("--")) throw new RecoveryError(usage);
    options[name] = value;
  }
  options.dataDir ??= env.DEZFIL_DATA_DIR?.trim() || undefined;
  if (!options.dataDir) throw new RecoveryError(usage);
  return options;
}

/** The address a link most often starts with: this machine, on the port the server is given. */
function suggestedOrigin(env) {
  return `http://localhost:${/^\d{1,5}$/.test(env.PORT ?? "") ? env.PORT : "3000"}`;
}

/** One line from the terminal, or null when the input ends or Ctrl+C is pressed. */
function askTerminal(question) {
  return new Promise(resolve => {
    const lines = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    let answer = null;
    lines.once("line", line => { answer = line; lines.close(); });
    lines.once("SIGINT", () => { process.stdout.write("\n"); lines.close(); });
    lines.once("close", () => resolve(answer));
    lines.setPrompt(question);
    lines.prompt();
  });
}

/**
 * @typedef {{ isTTY: boolean; canAsk?: boolean; env?: Record<string, string | undefined>;
 *   write: (value: string) => void; error: (value: string) => void; ask?: (question: string) => Promise<string | null> }} RecoveryIo
 */

/** With several active admins, ask which one; with one or none, leave the choice to recovery. */
async function chooseAdmin(emails, io) {
  if (emails.length < 2) return undefined;
  // JSON quoting prevents account text from controlling the terminal.
  io.write(`Several admins can get a new password:\n${emails.map((email, i) => `  ${i + 1}  ${JSON.stringify(email)}`).join("\n")}\n`);
  const answer = (await io.ask("Number: "))?.trim() ?? "";
  const index = /^\d+$/.test(answer) ? Number(answer) - 1 : -1;
  if (!emails[index]) throw new RecoveryError("No admin chosen. No credentials changed.");
  return emails[index];
}

async function askOrigin(env, io) {
  const suggested = suggestedOrigin(env);
  const answer = await io.ask(`Address you open Dezfil at [${suggested}]: `);
  if (answer === null) throw new RecoveryError("No address given. No credentials changed.");
  return answer.trim() || suggested;
}

/** Output is injected for tests; the executable uses only its invoking terminal.
 * @param {string[]} args
 * @param {RecoveryIo} io
 */
export async function runAdminRecover(args, io = {
  isTTY: process.stdout.isTTY === true,
  canAsk: process.stdin.isTTY === true && process.stdout.isTTY === true,
  env: process.env,
  write: value => process.stdout.write(value),
  error: value => process.stderr.write(value),
  ask: askTerminal,
}) {
  try {
    if (args.length === 1 && args[0] === "--help") { io.write(`${usage}\n`); return 0; }
    const env = io.env ?? {}, canAsk = io.canAsk === true && typeof io.ask === "function";
    const options = argumentsForRecovery(args, env);
    // Questions come only when the address is left out, so a caller that names it
    // never waits on a terminal nobody types into, such as docker exec -t without -i.
    if (options.origin === undefined && !canAsk) throw new RecoveryError(usage);
    if (!io.isTTY) throw new RecoveryError("Run admin recovery in a terminal. With docker exec or docker run, add -it. No credentials changed.");
    refuseExternalSignIn();
    if (options.origin === undefined) {
      // Read the store first, so a wrong folder or an unfinished setup stops before any question.
      const emails = recoveryAdmins({ dataDir: options.dataDir });
      if (options.email === undefined) options.email = await chooseAdmin(emails, io);
      options.origin = await askOrigin(env, io);
    }
    const result = recoverAdmin(/** @type {{ dataDir: string; origin: string; email?: string }} */ (options));
    // One write after the transaction commits. JSON quoting prevents account text from controlling the terminal.
    io.write(`Account: ${JSON.stringify(result.account.email)}\nExpires: ${new Date(result.expiresAt).toISOString()}\n${result.url}\n`
      + "Open the link before it expires to choose a new password. Maps and data are unchanged.\n");
    return 0;
  } catch (error) {
    io.error(`${recoveryFailure(error).message}\n`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await runAdminRecover(process.argv.slice(2));
}
