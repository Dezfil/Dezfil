import assert from "node:assert/strict";
import { test } from "node:test";
import { outcomeOf } from "./reporter.mjs";
import { OWN, notShared, parts, setupsOf } from "./setups.mjs";
import { compare, merge, problems, render, verdict } from "./summary.mjs";

const one = (title, outcome, more = {}) => ({ file: "a.spec.ts", line: 1, project: "chromium", title, outcome, seconds: 1, ...more });
const version = (name, tests, found = []) => ({ key: name, name, sha: "0123456789abcdef", tests: merge([{ setup: "s", tests }]), problems: found, times: [] });
const tried = (expectedStatus, ...statuses) => ({ expectedStatus, results: statuses.map((status) => ({ status })) });

test("a test is told by all of its tries", () => {
  assert.equal(outcomeOf(tried("passed", "passed")), "passed");
  assert.equal(outcomeOf(tried("passed", "failed", "passed")), "flaky");
  assert.equal(outcomeOf(tried("passed", "timedOut", "failed")), "failed");
  assert.equal(outcomeOf(tried("skipped", "skipped")), "skipped");
  assert.equal(outcomeOf(tried("passed")), "not run", "its turn never came");
  assert.equal(outcomeOf(tried("passed", "skipped")), "not run", "a test before it in its group failed");
  assert.equal(outcomeOf(tried("skipped", "failed", "skipped")), "failed", "a retry that skipped itself is no pass");
  assert.equal(outcomeOf(tried("failed", "failed")), "passed", "marked as failing, and it does");
});

test("of two servers that hold a test, the one that ran it speaks", () => {
  const tests = merge([
    { setup: "shared", tests: [one("x", "skipped"), one("y", "passed"), one("z", "failed")] },
    { setup: "own", tests: [one("x", "passed"), one("y", "failed"), one("z", "skipped")] },
  ]);
  assert.deepEqual([...tests.values()].map((each) => [each.title, each.outcome, each.setup]),
    [["x", "passed", "own"], ["y", "failed", "own"], ["z", "failed", "shared"]]);
});

test("two versions are compared by what failed", () => {
  const first = version("new", [one("p", "failed"), one("q", "failed"), one("r", "passed"), one("s", "failed"), one("t", "failed")]);
  const second = version("old", [one("p", "failed"), one("q", "flaky"), one("r", "failed"), one("t", "passed")]);
  assert.deepEqual(compare(first.tests, second.tests), {
    onlyFirst: ["a.spec.ts › s", "a.spec.ts › t"], onlySecond: ["a.spec.ts › r"],
    both: ["a.spec.ts › p", "a.spec.ts › q"],
  }, "a test that needed a second try on the other version is no difference");
  const text = render([first, second]);
  assert.match(text, /Failed only on new: 2/);
  assert.match(text, /`a\.spec\.ts:1` q \| failed \| flaky \|/, "how it ended on each version stands beside it");
  assert.match(text, /`a\.spec\.ts:1` s \| not in it \|/);
});

test("the run is red for a failure, for one of the first version alone, and for a part that did not finish", () => {
  const good = version("a", [one("p", "passed"), one("q", "flaky")]), bad = version("b", [one("p", "failed")]);
  assert.equal(verdict([good]), 0);
  assert.equal(verdict([bad]), 1);
  assert.equal(verdict([bad, bad]), 0, "it fails on both");
  assert.equal(verdict([good, bad]), 0);
  assert.equal(verdict([bad, good]), 1);
  assert.equal(verdict([version("c", [one("p", "passed")], ["s: no result"])]), 1);
});

test("a part without a result, a server that did not start and a run cut off are said", () => {
  assert.deepEqual(problems("shared-1-of-2", []), ["shared-1-of-2: no result; its job ended early"]);
  assert.deepEqual(problems("shared-1-of-2", [{ setup: "shared-1-of-2", status: "timedout", tests: [] }]), ["shared-1-of-2: stopped by its time limit"]);
  assert.deepEqual(problems("shared-1-of-2", [{ setup: "shared-1-of-2", problem: "The server ended", errors: ["x"] }]),
    ["shared-1-of-2: The server ended", "shared-1-of-2: x"]);
  assert.deepEqual(problems("shared-1-of-2", [{ setup: "shared-1-of-2", status: "failed", tests: [] }]), []);
});

test("text of a test cannot break the table", () => {
  const text = render([version("a", [one("a | b <i>", "failed", { error: "line\n| `x` |" })])]);
  assert.match(text, /a \\\| b \\<i\\>/);
  assert.match(text, /line \\\| \\`x\\` \\\| \|/);
});

test("every setup belongs to a part, and its specs are left out of the shared run", () => {
  assert.deepEqual(parts(2).slice(0, 2), ["shared-1-of-2", "shared-2-of-2"]);
  const own = parts(2).filter((part) => part.startsWith("own-")).flatMap(setupsOf);
  assert.deepEqual(own.map((setup) => setup.name).sort(), OWN.map((setup) => setup.name).sort());
  assert.equal(new Set(OWN.map((setup) => setup.name)).size, OWN.length, "names are result files");
  assert.ok(notShared.includes("label-faces") && !notShared.includes("settings-page"));
  assert.throws(() => setupsOf("own-9"), /No such part/);
});
