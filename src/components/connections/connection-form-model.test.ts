import { describe, expect, it } from "vitest";
import { missingFields, stillMissing } from "./connection-form-model";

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
