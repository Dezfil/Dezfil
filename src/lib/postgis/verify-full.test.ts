import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import net, { type AddressInfo } from "node:net";
import path from "node:path";
import tls from "node:tls";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/** Every name leads to this machine, as it would for whoever holds the way
 * to the database or its name's records. */
vi.mock("@/lib/net/egress", async (original) => ({
  ...await original<typeof import("@/lib/net/egress")>(), resolveAllowed: async () => ["127.0.0.1"],
}));
/** What this process trusts, and the authority made here: in the list that
 * `NODE_EXTRA_CA_CERTS` adds to, and in no other. */
const authorities = vi.hoisted(() => [] as string[]);
vi.mock("node:tls", async (original) => ({
  ...await original<typeof import("node:tls")>(), getCACertificates: (kind = "default") => kind === "default" ? authorities : [],
}));
import { testAccountScope } from "@/lib/test-support/accounts";
import { listConnections } from "@/lib/metadata/connections";
import { closeMetadataDb } from "@/lib/metadata/db";
import { resetSecretKeyCache } from "@/lib/secrets";
import { CERTIFICATE_FAILURE_LOCKED } from "./certificate-failure";
import { resolveCreateConnectionInput } from "./connection-input";
import { createConnection } from "./connection-service";
import { testConnection } from "./access";
import { connectionFailureSentence } from "./status";

/**
 * The certificate check through the engine's own Postgres client, against a
 * server that speaks just enough of the protocol to show what reached it:
 * the TLS request, and then the sign-in, with its user name, or nothing. The
 * certificates are made here, and the trusted authority stands among the ones
 * this process trusts, which is where the check takes its authorities from.
 */
const HOST = "db.example.org";
let dir: string;

const at = (name: string) => path.join(dir, name);
const openssl = (...args: string[]) => execFileSync("openssl", args, { cwd: dir, stdio: "pipe" });
function authority(name: string) {
  openssl("req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", `/CN=${name}`, "-keyout", `${name}.key`, "-out", `${name}.crt`);
}
function certificate(name: string, by: string, host: string) {
  writeFileSync(at(`${name}.ext`), `subjectAltName=DNS:${host}\n`);
  openssl("req", "-newkey", "rsa:2048", "-nodes", "-subj", `/CN=${host}`, "-keyout", `${name}.key`, "-out", `${name}.csr`);
  openssl("x509", "-req", "-in", `${name}.csr`, "-CA", `${by}.crt`, "-CAkey", `${by}.key`, "-set_serial", "1", "-days", "2", "-extfile", `${name}.ext`, "-out", `${name}.crt`);
}

beforeAll(() => {
  dir = mkdtempSync(path.join(process.env.DEZFIL_DATA_DIR!, "verify-full-"));
  authority("trusted"); authority("stranger");
  certificate("right", "trusted", HOST);
  certificate("other-name", "trusted", "other.example.net");
  certificate("unknown", "stranger", HOST);
  authorities.push(...tls.getCACertificates("default"), readFileSync(at("trusted.crt"), "utf8"));
}, 60_000);
afterAll(() => rmSync(dir, { recursive: true, force: true }));

let servers: net.Server[] = [];
beforeEach(() => vi.stubEnv("DEZFIL_DATA_DIR", dir));
afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all(servers.map((server) => new Promise((done) => server.close(done))));
  servers = [];
});

/** A server showing one certificate, or none: it answers a sign-in with a
 * refusal and keeps what the client sent after the TLS request, in the clear
 * too where it has no certificate. */
async function serverShowing(name: string | null, refusal = "password authentication failed") {
  const signIns: string[] = [];
  let asked = 0;
  const server = net.createServer((socket) => {
    socket.on("error", () => {});
    socket.once("data", () => {
      asked += 1;
      socket.write(name === null ? "N" : "S");
      const heard = name === null ? socket
        : new tls.TLSSocket(socket, { isServer: true, key: readFileSync(at(`${name}.key`)), cert: readFileSync(at(`${name}.crt`)) });
      heard.on("error", () => {});
      heard.once("data", (message: Buffer) => {
        signIns.push(message.toString("latin1"));
        const body = Buffer.from(`SFATAL\0VFATAL\0C28P01\0M${refusal}\0\0`);
        const head = Buffer.alloc(5);
        head.write("E"); head.writeInt32BE(body.length + 4, 1);
        heard.end(Buffer.concat([head, body]));
      });
    });
  });
  servers.push(server);
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  return { port: (server.address() as AddressInfo).port, signIns, asked: () => asked };
}
const connect = (port: number, extra: Record<string, unknown> = {}) =>
  testConnection(resolveCreateConnectionInput({ name: "City", host: HOST, port, database: "gis", username: "reader", password: "fixture-secret", ...extra }))
    .then(() => null, (error: { code?: string; message: string }) => error);

const REFUSED = /^The server's certificate is not one a trusted authority issued for this host, so no user name or password was sent\./;
const SIGN_IN_REFUSED = "Authentication failed. Check the username and password.";

describe("a connection that checks the server's certificate", () => {
  it("signs in where the certificate names the host as typed", async () => {
    const server = await serverShowing("right");
    expect(await connect(server.port)).toMatchObject({ code: "connection_failed", message: SIGN_IN_REFUSED });
    expect(server.signIns[0]).toContain("reader");
  }, 30_000);

  it.each([
    ["a trusted certificate for another name", "other-name"],
    ["the right name from an authority nobody trusts", "unknown"],
  ])("sends no sign-in to a server showing %s", async (_what, shown) => {
    const server = await serverShowing(shown);
    const error = await connect(server.port);
    expect(error).toMatchObject({ code: "connection_failed", message: expect.stringMatching(REFUSED) });
    // It was reached, so the silence after is the check's.
    expect(server.asked()).toBeGreaterThan(0);
    expect(server.signIns).toEqual([]);
    expect(JSON.stringify(error)).not.toContain("fixture-secret");
    // What is kept for the connection's page and later refreshes says the same.
    expect(connectionFailureSentence(error)).toBe(error!.message);
  }, 30_000);

  it("sends no sign-in to a server without SSL", async () => {
    const server = await serverShowing(null);
    expect(await connect(server.port)).toMatchObject({ code: "connection_failed" });
    expect(server.asked()).toBeGreaterThan(0);
    expect(server.signIns).toEqual([]);
    // The same server hears a connection that does not require SSL.
    await connect(server.port, { ssl: false });
    expect(server.signIns[0]).toContain("reader");
  }, 30_000);

  it("does not say that nothing was sent where it does not check", async () => {
    const server = await serverShowing("unknown", "certificate verify failed");
    const error = await connect(server.port, { sslVerify: false });
    expect(server.signIns[0]).toContain("reader");
    expect(error).toMatchObject({ code: "connection_failed", message: expect.not.stringMatching(REFUSED) });
  }, 30_000);

  it("is a choice: SSL alone signs in to the same server", async () => {
    const server = await serverShowing("unknown");
    expect(await connect(server.port, { sslVerify: false })).toMatchObject({ message: SIGN_IN_REFUSED });
    expect(server.signIns[0]).toContain("reader");
  }, 30_000);

  it("reads the authorities this server trusts from one file, written again when it is changed", async () => {
    const server = await serverShowing("right");
    await connect(server.port);
    const files = () => readdirSync(at("tmp")).filter((name) => name.startsWith("trusted-roots-"));
    expect(files()).toHaveLength(1);
    const file = path.join(at("tmp"), files()[0]);
    const written = readFileSync(file, "utf8");
    for (const root of authorities) expect(written.includes(root.trim())).toBe(true);
    writeFileSync(file, readFileSync(at("stranger.crt")));
    const impostor = await serverShowing("unknown");
    expect(await connect(impostor.port)).toMatchObject({ message: expect.stringMatching(REFUSED) });
    expect(impostor.signIns).toEqual([]);
    expect(files()).toHaveLength(1);
    expect(readFileSync(file, "utf8")).toBe(written);
  }, 30_000);
});

describe("a connection made from a string that asks for channel binding", () => {
  beforeEach(() => { closeMetadataDb(); resetSecretKeyCache(); });
  afterEach(() => { closeMetadataDb(); resetSecretKeyCache(); });
  // As providers hand it out: `require` alone would leave the check off.
  const create = (port: number) => createConnection(testAccountScope(), {
    name: "City", url: `postgres://reader:fixture-secret@${HOST}:${port}/gis?sslmode=require&channel_binding=require`,
  }).then(() => null, (error: { code?: string; message: string }) => error);

  it.each([
    ["a certificate from an authority nobody trusts", "unknown", CERTIFICATE_FAILURE_LOCKED],
    ["a trusted certificate for another name", "other-name", CERTIFICATE_FAILURE_LOCKED],
    ["no SSL at all", null, "The server is unreachable. Check host, port, and network."],
  ])("sends no sign-in to a server with %s", async (_what, shown, says) => {
    const server = await serverShowing(shown);
    const error = await create(server.port);
    expect(error).toMatchObject({ code: "connection_failed", message: says });
    expect(server.asked()).toBeGreaterThan(0);
    expect(server.signIns).toEqual([]);
    expect(JSON.stringify(error)).not.toContain("fixture-secret");
    expect(listConnections(testAccountScope())).toEqual([]);
  }, 30_000);

  it("signs in to the server the certificate names", async () => {
    const server = await serverShowing("right");
    expect(await create(server.port)).toMatchObject({ message: SIGN_IN_REFUSED });
    expect(server.signIns[0]).toContain("reader");
  }, 30_000);
});
