import { describe, expect, it } from "vitest";
import { addressOf, missingFields, namedIn, stillMissing, switchesAfter } from "./connection-form-model";

const full = { name: "City", host: "db.example.org", database: "gis", username: "reader", password: "secret" };

describe("what a connection form misses", () => {
  it("names all of it at once, in the form's order", () => {
    const empty = { name: " ", host: "", database: "", username: "\t", password: "" };
    expect(Object.entries(missingFields("add", empty))).toEqual([
      ["name", "Give the connection a name."],
      ["host", "Enter the host."],
      ["database", "Enter the database."],
      ["username", "Enter the username."],
      ["password", "Enter the password."],
    ]);
    // A saved connection keeps its password when none is typed.
    expect(Object.keys(missingFields("edit", empty))).toEqual(["name", "host", "database", "username"]);
  });

  it("misses nothing in a full form, and takes a password of spaces as one", () => {
    expect(missingFields("add", full)).toEqual({});
    expect(missingFields("add", { ...full, password: "  " })).toEqual({});
  });

  it("drops the marks of the fields that got something", () => {
    const missing = missingFields("add", { ...full, name: "", host: "", database: "" });
    expect(Object.keys(stillMissing(missing, ["host", "database"]))).toEqual(["name"]);
    expect(stillMissing(missing, ["port"])).toEqual(missing);
  });
});

describe("the switches after a pasted string", () => {
  const V = { ssl: true, sslVerify: true }, S = { ssl: true, sslVerify: false }, OFF = { ssl: false, sslVerify: false };

  it("are what the string says, where it says something", () => {
    for (const own of [V, S, OFF]) {
      expect(switchesAfter({ ssl: true, sslVerify: true }, own)).toEqual(V);
      expect(switchesAfter({ ssl: true, sslVerify: false }, own)).toEqual(S);
      expect(switchesAfter({ ssl: false }, own)).toEqual(OFF);
    }
  });

  it("are the person's after one that says nothing", () => {
    for (const own of [V, S, OFF]) expect(switchesAfter({}, own)).toEqual(own);
  });
});

describe("the address a pasted string gives", () => {
  it("is as in an empty form where the string leaves something out", () => {
    expect(addressOf({ host: "db.example.org" })).toEqual({ host: "db.example.org", port: "5432", database: "", username: "", password: "" });
    expect(addressOf({ host: "db.example.org", port: "", password: "" }).port).toBe("5432");
  });

  it("is all of the string's where it names everything", () => {
    const said = { host: "db.example.org", port: "6543", database: "gis", username: "reader", password: " s " };
    expect(addressOf(said)).toEqual(said);
    expect(namedIn(said)).toEqual(["host", "port", "database", "username", "password"]);
    expect(namedIn({ host: "db.example.org", database: "" })).toEqual(["host"]);
  });
});
