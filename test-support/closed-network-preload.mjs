// Preloaded into a server under test, and only there: no name outside this
// machine resolves for it, so nothing it asks for leaves the machine, and
// each name it looks up is written to the file DEZFIL_TEST_NAMES_LOG names.
// With DEZFIL_TEST_DEFAULT_HOST_PORT the built-in basemaps' default host is
// the one name that answers: its https connections reach a stand-in on that
// port of this machine, which records what was asked of it.
import dns from "node:dns";
import { appendFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import net from "node:net";

const log = process.env.DEZFIL_TEST_NAMES_LOG;
if (!log) throw new Error("The closed network needs DEZFIL_TEST_NAMES_LOG to name its file.");
if (process.env.PORT === "3000") throw new Error("The closed network is for a server under test, on a port of its own.");
appendFileSync(log, "");

const DEFAULT_HOST = "tiles.openfreemap.org";
const standIn = Number(process.env.DEZFIL_TEST_DEFAULT_HOST_PORT ?? 0);
const LOCAL = new Set(["localhost", "127.0.0.1", "::1"]);

/** This machine for the stand-in's name; undefined for a local name, which
 * the system answers; else no such name. */
function answer(name) {
  if (LOCAL.has(name) || net.isIP(name)) return undefined;
  appendFileSync(log, `${name}\n`);
  if (standIn && name === DEFAULT_HOST) return { address: "127.0.0.1", family: 4 };
  throw Object.assign(new Error(`getaddrinfo ENOTFOUND ${name}`), { code: "ENOTFOUND", syscall: "getaddrinfo", hostname: name });
}

const { lookup } = dns;
dns.lookup = (name, options, done) => {
  const callback = typeof options === "function" ? options : done;
  const wanted = typeof options === "function" ? {} : options;
  let found;
  try { found = answer(name); } catch (error) { process.nextTick(callback, error); return; }
  if (!found) { lookup(name, options, done); return; }
  if (wanted?.all) process.nextTick(callback, null, [found]);
  else process.nextTick(callback, null, found.address, found.family);
};
const later = dns.promises.lookup;
dns.promises.lookup = async (name, options) => {
  const found = answer(name);
  if (!found) return later(name, options);
  return options?.all ? [found] : found;
};

// The stand-in listens on a port of its own; its name's https port is 443.
if (standIn) {
  const { connect } = net.Socket.prototype;
  net.Socket.prototype.connect = function (...args) {
    const [options] = args;
    if (options && typeof options === "object" && options.host === "127.0.0.1" && Number(options.port) === 443) {
      return connect.call(this, { ...options, port: standIn }, ...args.slice(1));
    }
    return connect.apply(this, args);
  };
}
syncBuiltinESMExports();
