import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PgConnection } from "@/lib/metadata/connections";
import { CERTIFICATE_FAILURE, CERTIFICATE_FAILURE_LOCKED } from "@/lib/postgis/certificate-failure";
import {
  ASKED, NOT_ASKED, REFUSED, SAVED_AS, SECRETS, STARTS, STRING_FORMS, asks, outcomeOf, tableCases, withMode,
  type Start, type StringForm,
} from "@/lib/test-support/connection-string-cases";
import { ERROR_CATALOGUE } from "@/lib/api/error-catalogue";
import { mountForm } from "../testing/field-host";
import { ConnectionForm } from "./ConnectionForm";

/**
 * The form with a connection URL in it: what the URL turns on and holds, what
 * it leaves alone, and the fields that miss something. The form reads the URL
 * itself and sends fields alone, so it is held to the same table as the API.
 */
const SSL = "Require SSL for this connection";
const CHECK = "Check the server's certificate";
const NOTICE = "Dezfil can’t use channel_binding=require and left it out. The server’s certificate is checked instead.";
const LOCKED = "On, because this URL asks for a protected connection.";
const saved: PgConnection = {
  id: "c1", name: "City", host: "prior.example.org", port: 5432, database: "prior", username: "prior", ssl: true, sslVerify: false,
  createdAt: "2026-08-31T00:00:00.000Z", status: "connected", lastCheckedAt: null, lastCheckError: null, serverVersion: null, postgisVersion: null,
};

let form: ReturnType<typeof mountForm>;
let answer: () => Response;
let sent: Record<string, unknown>[];
beforeEach(() => {
  sent = [];
  answer = () => Response.json({ ...saved, name: "City" });
  vi.stubGlobal("fetch", vi.fn(async (_input: string, init: RequestInit) => { sent.push(JSON.parse(String(init.body))); return answer(); }));
  form = mountForm();
  Object.assign(window, { setTimeout: (run: () => void) => { run(); return 0; } });
});
afterEach(() => { form.unmount(); vi.unstubAllGlobals(); });

const field = (label: string) => {
  const found = form.all("label").find((one) => one.textContent === label || one.textContent.startsWith(`${label} `));
  if (!found) throw new Error(`no field ${label}`);
  return found.querySelector("input")!;
};
const has = (label: string) => form.all("label").some((one) => one.textContent === label);
const url = () => field("Paste a connection URL");
const on = (label: string) => has(label) && form.props(field(label)).checked as unknown as boolean;
const read = () => outcomeOf({ ssl: on(SSL), sslVerify: on(CHECK) });
const click = (label: string, checked: boolean) => form.props(field(label)).onChange?.({ target: { checked } });
/** What a control says beside its name. */
const said = (label: string) => (field(label).getAttribute("aria-describedby") ?? "").split(" ").filter(Boolean)
  .map((id) => form.document.getElementById(id)?.textContent ?? "says nothing").join(" ");

async function open(start: Start) {
  const connection = start === "new" ? undefined : { ...saved, ...SAVED_AS[start] };
  await form.render(<ConnectionForm key={start + Math.random()} mode={connection ? "edit" : "add"} connection={connection} onSaved={() => {}} />);
  if (connection) await form.press(form.button("Paste a new connection URL"));
}
const submit = async (start: Start) => {
  await form.press(form.button(start === "new" ? "Test & save connection" : "Test & save changes"));
  await form.settle();
};

describe.each(Object.keys(STRING_FORMS) as StringForm[])("a connection URL in the form, as %s", (kind) => {
  it.each(STARTS)("turns on and holds both switches when it asks for channel binding (%s)", async (start) => {
    // The person's own choice here is a press on a switch, which holds.
    for (const { mode } of tableCases(true).filter((one) => one.start === start && one.outcome === "V" && Object.keys(one.own).length === 0)) {
      for (const binding of ASKED) {
        await open(start);
        await form.type(url(), STRING_FORMS[kind](withMode(mode, binding)));
        expect(read()).toBe("V");
        for (const label of [SSL, CHECK]) {
          expect(field(label).getAttribute("aria-disabled")).toBe("true");
          expect(said(label)).toBe(LOCKED);
          await form.press(field(label));
          click(label, false);
          await form.settle();
          expect(read()).toBe("V");
        }
        expect(url().getAttribute("aria-invalid")).toBeNull();
        expect(said("Paste a connection URL")).toBe(NOTICE);
        // Heard, too, and nothing repeats what was pasted.
        expect(form.all("[aria-live]").some((one) => one.textContent === NOTICE)).toBe(true);
        for (const secret of SECRETS) expect(form.main.textContent).not.toContain(secret);
        expect([field("Host").value, field("Port").value, field("Database").value, field("Username").value]).toEqual(["pasted.example.org", "6543", "next", "pasted"]);
        expect(form.wrong(url())).toBeNull();
      }
    }
    await form.type(field("Connection name"), "City");
    await submit(start);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ host: "pasted.example.org", password: "fixture-pasted-secret", ssl: true, sslVerify: true });
    expect(JSON.stringify(sent[0])).not.toMatch(/url|channel_binding/i);
  }, 60_000);

  it.each(STARTS)("holds nothing when it does not ask (%s)", async (start) => {
    for (const { mode, outcome } of tableCases(false).filter((one) => one.start === start && Object.keys(one.own).length === 0)) {
      for (const binding of NOT_ASKED) {
        await open(start);
        await form.type(url(), STRING_FORMS[kind](withMode(mode, binding)));
        // Where the API would refuse to lose a saved check, the form keeps it.
        expect(read(), mode).toBe(outcome === "x" ? "V" : outcome);
        expect(field(SSL).getAttribute("aria-disabled")).toBeNull();
        expect(form.main.textContent).not.toContain(NOTICE);
      }
    }
  }, 60_000);

  it.each(STARTS)("fills nothing when it contradicts itself, and holds what it asks for (%s)", async (start) => {
    for (const { string, says } of REFUSED) {
      await open(start);
      const before = read();
      await form.type(url(), STRING_FORMS[kind](string));
      expect(form.wrong(url()), JSON.stringify(string)).toBe(says);
      expect(read()).toBe(asks(string) ? "V" : before);
      expect(field(SSL).getAttribute("aria-disabled")).toBe(asks(string) ? "true" : null);
      expect(form.main.textContent).not.toContain(NOTICE);
      expect(field("Host").value).toBe(start === "new" ? "" : "prior.example.org");
      for (const secret of SECRETS) expect(form.main.textContent).not.toContain(secret);
    }
  }, 60_000);
});

describe.each(Object.keys(STRING_FORMS) as StringForm[])("a text that is refused after one that was taken, as %s", (kind) => {
  const taken = STRING_FORMS[kind]([["channel_binding", "require"]]);
  const refused = STRING_FORMS[kind]([["channel_binding", "require"], ["sslmode", "disable"]]);

  it.each(STARTS)("keeps both switches, and is not sent until it is corrected or gone (%s)", async (start) => {
    for (const [then, held] of [[taken, true], ["", false]] as const) {
      sent = [];
      await open(start);
      await form.type(url(), taken);
      await form.type(field("Connection name"), "City");
      await form.type(url(), refused);
      for (const label of [SSL, CHECK]) {
        expect(said(label)).toBe(LOCKED);
        click(label, false);
        await form.settle();
        expect(read()).toBe("V");
      }
      // The fields are full from the text before, and still nothing goes out.
      expect(field("Host").value).toBe("pasted.example.org");
      await submit(start);
      expect(sent).toEqual([]);
      expect(form.document.activeElement).toBe(url());
      expect(form.wrong(url())).toMatch(/^This connection string contradicts itself/);
      await form.type(url(), then);
      expect(form.wrong(url())).toBeNull();
      expect(field(CHECK).getAttribute("aria-disabled")).toBe(held ? "true" : null);
      await submit(start);
      expect(sent).toHaveLength(1);
      expect(sent[0]).toMatchObject({ host: "pasted.example.org", ssl: true, sslVerify: true });
    }
  });

  it("sends nothing beside a text that asks for nothing and cannot be read", async () => {
    await open("new");
    await form.type(url(), taken);
    await form.type(field("Connection name"), "City");
    await form.type(url(), "pasted.example.org");
    expect(field(CHECK).getAttribute("aria-disabled")).toBeNull();
    await submit("new");
    expect(sent).toEqual([]);
    expect(form.wrong(url())).toBe("That does not look like a Postgres URL.");
    expect(form.document.activeElement).toBe(url());
  });
});

describe("a second address pasted over the first", () => {
  const FIRST = { URL: "postgres://first:first-secret@first.example.org:6543/first", keys: "host=first.example.org port=6543 dbname=first user=first password=first-secret" };
  const LABELS = ["Host", "Port", "Database", "Username", "Password"];
  const shown = () => LABELS.map((label) => field(label).value);
  const asking = (kind: keyof typeof FIRST, mode: string) => FIRST[kind] + (kind === "URL" ? `?sslmode=${mode}` : ` sslmode=${mode}`);
  const SECOND: [what: string, address: string, fields: string[]][] = [
    ["names no port and no password", "postgresql://second@second.example.org/second", ["second.example.org", "5432", "second", "second", ""]],
    ["names the server alone", "postgres://second.example.org", ["second.example.org", "5432", "", "", ""]],
    ["is a string of keys without them", "host=second.example.org dbname=second user=second", ["second.example.org", "5432", "second", "second", ""]],
    ["is a string of keys with nothing in them", "host=second.example.org port= dbname=second user=second password=", ["second.example.org", "5432", "second", "second", ""]],
    ["names everything", "postgres://second:second-secret@second.example.org:7654/second", ["second.example.org", "7654", "second", "second", "second-secret"]],
  ];

  describe.each(["new", "SSL alone", "checked"] as const)("in the form of a connection that is %s", (kind) => {
    const connection = kind === "new" ? undefined : { ...saved, port: 5444, sslVerify: kind === "checked" };
    const start = async () => {
      await form.render(<ConnectionForm key={Math.random()} mode={connection ? "edit" : "add"} connection={connection} onSaved={() => {}} />);
      if (connection) await form.press(form.button("Paste a new connection URL"));
      await form.type(field("Connection name"), "Named by hand");
    };
    const own = kind === "SSL alone" ? "S" : "V";

    it.each(SECOND)("keeps nothing of the first when it %s", async (_what, address, fields) => {
      for (const first of ["URL", "keys"] as const) for (const mode of ["disable", "require", "verify-full"]) {
        sent = [];
        await start();
        await form.type(url(), asking(first, mode));
        await form.type(url(), address);
        expect(shown(), `${first} ${mode}`).toEqual(fields);
        // The encryption is the person's again, not what the first one asked for.
        expect(read(), `${first} ${mode}`).toBe(own);
        expect(field("Connection name").value).toBe("Named by hand");
        // What is missing is typed in, as it would be in an empty form.
        for (const label of ["Database", "Username", "Password"]) if (!field(label).value) await form.type(field(label), "typed");
        await submit(kind === "new" ? "new" : "SSL alone");
        expect(sent).toHaveLength(1);
        expect(JSON.stringify(sent[0])).not.toMatch(/first|6543|5444|prior/);
        expect(sent[0]).toMatchObject({ name: "Named by hand", host: "second.example.org", port: fields[1], ssl: true, sslVerify: own === "V" });
      }
    });

    it("keeps the encryption chosen by hand where it says nothing of it", async () => {
      await start();
      click(CHECK, own !== "V");
      await form.settle();
      const chosen = read();
      expect(chosen).not.toBe(own);
      await form.type(url(), asking("URL", own === "V" ? "verify-full" : "disable"));
      await form.type(url(), SECOND[0][1]);
      expect(read()).toBe(chosen);
    });

    it("lets a field be corrected by hand without touching the others", async () => {
      await start();
      await form.type(url(), asking("URL", "verify-full"));
      await form.type(field("Host"), "corrected.example.org");
      expect(shown()).toEqual(["corrected.example.org", "6543", "first", "first", "first-secret"]);
      expect(read()).toBe("V");
    });
  });

  it("never sends the stored password to the server it names", async () => {
    await open("checked");
    await form.type(url(), FIRST.URL);
    await form.type(url(), SECOND[0][1]);
    await submit("checked");
    expect(sent).toEqual([]);
    expect(form.all('[role="alert"]').map((one) => one.textContent.trim())).toEqual([ERROR_CATALOGUE.connection_password_required]);
  });

  it("does not switch a saved check off, whatever it and the first one ask for", async () => {
    for (const mode of ["require", "prefer", "disable"]) {
      await open("checked");
      await form.type(url(), asking("URL", "verify-full"));
      await form.type(url(), asking("URL", mode));
      expect(read(), mode).toBe("V");
      expect(form.main.textContent).toContain("SSL and the certificate check stay on");
    }
  });

  it("follows the second one where the person had switched a saved check off", async () => {
    await open("checked");
    click(CHECK, false);
    await form.settle();
    await form.type(url(), asking("URL", "verify-full"));
    await form.type(url(), asking("URL", "require"));
    expect(read()).toBe("S");
  });
});

describe("the switches after such a URL", () => {
  const asking = STRING_FORMS.URL([["sslmode", "require"], ["channel_binding", "require"]]);

  it("stay on and are the person's again when the URL is taken out", async () => {
    await open("new");
    await form.type(url(), asking);
    await form.type(url(), "");
    expect(read()).toBe("V");
    expect(field(CHECK).getAttribute("aria-disabled")).toBeNull();
    expect(said(CHECK)).toContain("Turn it off only if");
    expect(form.main.textContent).not.toContain(NOTICE);
    click(CHECK, false);
    await form.settle();
    expect(read()).toBe("S");
  });

  it("follow the URL without the demand", async () => {
    await open("new");
    await form.type(url(), asking);
    await form.type(url(), STRING_FORMS.URL([["sslmode", "require"]]));
    expect(read()).toBe("S");
    expect(field(CHECK).getAttribute("aria-disabled")).toBeNull();
  });

  it("are named with the way when the check fails, and with today's help otherwise", async () => {
    answer = () => Response.json({ error: { code: "connection_failed", message: CERTIFICATE_FAILURE } }, { status: 502 });
    for (const [string, says] of [[asking, CERTIFICATE_FAILURE_LOCKED], [STRING_FORMS.URL([["sslmode", "verify-full"]]), CERTIFICATE_FAILURE]]) {
      await open("new");
      await form.type(url(), string);
      await form.type(field("Connection name"), "City");
      await submit("new");
      expect(form.all('[role="alert"]').map((one) => one.textContent.trim())).toEqual([says]);
      expect(says.includes("take channel_binding=require out of the URL")).toBe(string === asking);
    }
  });
});

describe("a form that misses something", () => {
  it("marks every empty field at once, leads to the first, and lets go of each as it is filled", async () => {
    await open("new");
    await submit("new");
    expect(sent).toEqual([]);
    const wrong = () => ["Connection name", "Host", "Port", "Database", "Username", "Password"].map((label) => form.wrong(field(label)));
    expect(wrong()).toEqual(["Give the connection a name.", "Enter the host.", null, "Enter the database.", "Enter the username.", "Enter the password."]);
    expect(form.document.activeElement).toBe(field("Connection name"));
    await form.type(field("Connection name"), "C");
    expect(wrong()[0]).toBeNull();
    // A pasted URL fills the rest and takes their marks along.
    await form.type(url(), STRING_FORMS.URL([["sslmode", "verify-full"]]));
    expect(wrong()).toEqual([null, null, null, null, null, null]);
    await submit("new");
    expect(sent).toHaveLength(1);
  });

  it("leads to the first that is empty, on every press, beside a URL that filled the others", async () => {
    await open("new");
    await form.type(url(), STRING_FORMS.URL([["channel_binding", "require"]]));
    for (let press = 0; press < 2; press += 1) {
      await submit("new");
      expect(form.document.activeElement).toBe(field("Connection name"));
      expect(form.all('[role="alert"]').map((one) => one.textContent)).toEqual(["Give the connection a name."]);
    }
    expect(said("Paste a connection URL")).toBe(NOTICE);
  });

  it("asks for no password when a saved connection is changed", async () => {
    await form.render(<ConnectionForm mode="edit" connection={saved} onSaved={() => {}} />);
    await form.type(field("Database"), "");
    await submit("SSL alone");
    expect(form.all('[role="alert"]').map((one) => one.textContent)).toEqual(["Enter the database."]);
    expect(form.document.activeElement).toBe(field("Database"));
  });
});
