import { describe, expect, it } from "vitest";
import { brokenDetail, brokenPage, isPublished } from "./broken-page";

/** The words of the card for a page that broke, address by address. */

describe("what stopped, and the way back", () => {
  it.each([
    ["/maps/m1", "This map stopped working", "Go to Maps", "/maps"],
    ["/workflows/w1", "This workflow stopped working", "Go to Workflows", "/workflows"],
    ["/tables/roads", "This dataset stopped working", "Go to Data", "/data"],
    ["/projects/p1", "This project stopped working", "Go to Projects", "/projects"],
    ["/maps", "The list of maps stopped working", "Go to Home", "/"],
    ["/data", "The list of datasets stopped working", "Go to Home", "/"],
    ["/workflows", "The list of workflows stopped working", "Go to Home", "/"],
    ["/projects", "The list of projects stopped working", "Go to Home", "/"],
    ["/connections", "The list of connections stopped working", "Go to Home", "/"],
    ["/templates", "The list of templates stopped working", "Go to Home", "/"],
    ["/users", "The list of users stopped working", "Go to Home", "/"],
    // Nobody shall think that the database behind it stopped.
    ["/connections/c1", "This page stopped working", "Go to Home", "/"],
    ["/connections/new", "This page stopped working", "Go to Home", "/"],
    ["/templates/harbours", "This page stopped working", "Go to Home", "/"],
    ["/settings/general", "This page stopped working", "Go to Home", "/"],
    ["/sql", "This page stopped working", "Go to Home", "/"],
    ["/sign-in", "This page stopped working", "Go to Home", "/"],
    ["/constructor", "This page stopped working", "Go to Home", "/"],
    [null, "This page stopped working", "Go to Home", "/"],
    // A link to Home would go nowhere from Home.
    ["/", "This page stopped working", "Go to Maps", "/maps"],
  ])("%s", (pathname, title, says, href) => {
    expect(brokenPage(pathname, false)).toEqual({ title, text: "Everything that was saved is still there. Reload to go on.", back: { says, href } });
    // The way back always leaves the page that broke.
    expect(href).not.toBe(pathname);
  });

  it("does not say that a change is safe that is not saved", () => {
    for (const pathname of ["/maps/m1", "/maps", "/settings/general", null]) {
      expect(brokenPage(pathname, true).text).toBe("Your last change may not be saved. Reload to go on.");
    }
  });

  it("knows a published map's address", () => {
    expect(["/v/tok", "/v/tok/x"].every(isPublished)).toBe(true);
    expect([null, "/", "/v", "/views/1", "/maps/v"].some(isPublished)).toBe(false);
  });
});

describe("the technical detail", () => {
  const thrown = (message: string, digest?: string) => Object.assign(new Error(message), { digest });
  it.each([
    ["a message", thrown("Cannot read properties of null"), "Cannot read properties of null"],
    ["a message and the server's number", thrown("The page broke", "2338472"), "The page broke\nDigest 2338472"],
    ["a number alone", thrown("", "2338472"), "Digest 2338472"],
    ["a message of several lines", thrown("Minified error 31\nsee the page"), "Minified error 31\nsee the page"],
    ["a message that carries a stack", thrown("Boom\n    at draw (/srv/app/page.js:1:2)\n    at run (/srv/app/x.js:3:4)"), "Boom"],
    ["words thrown bare", "out of memory", "out of memory"],
    ["nothing to tell", {}, null],
    ["null", null, null],
    ["undefined", undefined, null],
  ])("%s", (_what, error, detail) => {
    expect(brokenDetail(error)).toBe(detail);
  });
});
