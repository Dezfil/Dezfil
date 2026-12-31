#!/usr/bin/env node
// Turns the result files of all parts into one table.
//
//   node summary.mjs --results <folder> --plan '<versions JSON>' --parts '<parts JSON>' --out <folder>
//
// The folder holds one folder per job, named result-<key>-<part>. Writes
// summary.md and summary.json, and prints the first. Ends with 1 when a part
// did not finish, when a test failed, or, with a second version, when a test
// failed on the first version and not on the second.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";
import { setupsOf } from "./setups.mjs";

const OUTCOMES = ["passed", "failed", "flaky", "skipped", "not run"];
const LABELS = {
  passed: "Passed", failed: "Failed", flaky: "Flaky (failed once, passed on retry)", skipped: "Skipped", "not run": "Not run",
};
/** When two setups hold the same test, the one that ran it speaks for it,
 * and of two that ran it the worse. */
const WEIGHT = { skipped: 0, "not run": 1, passed: 2, flaky: 3, failed: 4 };

export const idOf = (test) => `${test.project === "chromium" || !test.project ? "" : `[${test.project}] `}${test.file} › ${test.title}`;

/** One version's tests by name, from the result files of its setups. */
export function merge(results) {
  const tests = new Map();
  for (const result of results) for (const test of result.tests ?? []) {
    const id = idOf(test), held = tests.get(id);
    if (!held || WEIGHT[test.outcome] > WEIGHT[held.outcome]) tests.set(id, { ...test, setup: result.setup });
  }
  return tests;
}

/** What went wrong around the tests: a part without a result, a setup that
 * did not start, a run cut off by its time limit. */
export function problems(part, results) {
  const found = [];
  for (const { name } of setupsOf(part)) {
    const result = results.find((each) => each.setup === name);
    if (!result) found.push(`${name}: no result; its job ended early`);
    else if (result.problem) found.push(`${name}: ${result.problem}`);
    else if (result.status === "timedout") found.push(`${name}: stopped by its time limit`);
    else if (result.status === "interrupted") found.push(`${name}: interrupted`);
    for (const error of result?.errors ?? []) found.push(`${name}: ${error}`);
  }
  return found;
}

/** What failed on one version alone. A test that failed on one and needed a
 * second try on the other is no difference between them, so it stands under
 * both. */
export function compare(first, second) {
  const ids = [...new Set([...first.keys(), ...second.keys()])].sort();
  const failed = (tests, id) => tests.get(id)?.outcome === "failed";
  const shaky = (tests, id) => failed(tests, id) || tests.get(id)?.outcome === "flaky";
  return {
    onlyFirst: ids.filter((id) => failed(first, id) && !shaky(second, id)),
    onlySecond: ids.filter((id) => failed(second, id) && !shaky(first, id)),
    both: ids.filter((id) => (failed(first, id) && shaky(second, id)) || (failed(second, id) && shaky(first, id))),
  };
}

const cell = (text) => String(text ?? "").replace(/\s+/g, " ").replace(/[\\|`<>*_[\]]/g, "\\$&").trim();
const count = (tests, outcome) => [...tests.values()].filter((test) => test.outcome === outcome).length;
const where = (test) => `${test.file}:${test.line}`;

function details(title, lines) {
  return lines.length ? [`<details><summary>${title}</summary>`, "", ...lines, "", "</details>", ""] : [];
}
/** A table of tests; `beside` adds how each ended on the versions given. */
function failures(ids, tests, beside = []) {
  return [
    `| Test | ${beside.map((v) => `${cell(v.name)} | `).join("")}First error |`,
    `|---|${beside.map(() => "---|").join("")}---|`,
    ...ids.map((id) => {
      const test = tests.get(id);
      const states = beside.map((v) => `${v.tests.get(id)?.outcome ?? "not in it"} | `).join("");
      return `| ${test.project === "chromium" || !test.project ? "" : `${test.project}: `}\`${where(test)}\` ${cell(test.title)} | ${states}${cell(test.error).slice(0, 300)} |`;
    }),
  ];
}
function skipped(tests) {
  const reasons = new Map();
  for (const test of tests.values()) if (test.outcome === "skipped") {
    const reason = test.reason || "no reason given";
    reasons.set(reason, [...(reasons.get(reason) ?? []), test]);
  }
  return [...reasons].sort((a, b) => b[1].length - a[1].length)
    .map(([reason, held]) => `- ${held.length}: ${cell(reason)} (${[...new Set(held.map((test) => test.file))].map((file) => `\`${file}\``).join(", ")})`);
}

export function render(versions) {
  const [first, second] = versions;
  const lines = [`# Browser suite: ${versions.map((v) => `${v.name} (${v.sha.slice(0, 9)})`).join(" and ")}`, ""];
  lines.push(`| | ${versions.map((v) => cell(v.name)).join(" | ")} |`, `|---|${versions.map(() => "---:|").join("")}`);
  for (const outcome of OUTCOMES) lines.push(`| ${LABELS[outcome]} | ${versions.map((v) => count(v.tests, outcome)).join(" | ")} |`);
  lines.push(`| Tests | ${versions.map((v) => v.tests.size).join(" | ")} |`, "");

  for (const v of versions) if (v.problems.length) {
    lines.push(`**Not complete on ${cell(v.name)}:**`, "", ...v.problems.map((problem) => `- ${cell(problem).slice(0, 500)}`), "");
  }
  if (second) {
    const { onlyFirst, onlySecond, both } = compare(first.tests, second.tests);
    lines.push("Some cases depend on how fast the machine is, and fail in one run and pass in the next. " +
      "Before you read a failure on one version alone as a difference, start the comparison again.", "");
    lines.push(`## Failed only on ${cell(first.name)}: ${onlyFirst.length}`, "", ...(onlyFirst.length ? failures(onlyFirst, first.tests, [second]) : []), "");
    lines.push(`## Failed only on ${cell(second.name)}: ${onlySecond.length}`, "", ...(onlySecond.length ? failures(onlySecond, second.tests, [first]) : []), "");
    lines.push(`## Failed on both: ${both.length}`, "", ...(both.length ? failures(both, first.tests, versions) : []), "");
  } else {
    const failed = [...first.tests].filter(([, test]) => test.outcome === "failed").map(([id]) => id).sort();
    if (failed.length) lines.push("## Failed", "", ...failures(failed, first.tests), "");
  }
  for (const v of versions) {
    const of = second ? ` on ${cell(v.name)}` : "";
    const flaky = [...v.tests].filter(([, test]) => test.outcome === "flaky").map(([id]) => id).sort();
    lines.push(...details(`Flaky${of}: ${flaky.length}`, flaky.length ? failures(flaky, v.tests) : []));
    const waiting = [...v.tests.values()].filter((test) => test.outcome === "not run");
    lines.push(...details(`Not run${of}: ${waiting.length}, behind a failure earlier in their group or past the time limit`,
      waiting.map((test) => `- \`${where(test)}\` ${cell(test.title)}`)));
    lines.push(...details(`Skipped${of}: ${count(v.tests, "skipped")}`, skipped(v.tests)));
    lines.push(...details(`Time of each job${of}`, v.times.map(({ part, minutes }) => `- ${part}: ${minutes} min`)));
    const compared = [...v.tests.values()].filter((test) => test.comparisons);
    lines.push(`Pictures${of}: the stored ones are cut on macOS and cannot match here. ${compared.length} tests ran with their ` +
      `${compared.reduce((sum, test) => sum + test.comparisons, 0)} comparisons left out; the ones that hold nothing else skip themselves.`, "");
  }
  return lines.join("\n");
}

export function verdict(versions) {
  if (versions.some((v) => v.problems.length)) return 1;
  const [first, second] = versions;
  return (second ? compare(first.tests, second.tests).onlyFirst.length : count(first.tests, "failed")) > 0 ? 1 : 0;
}

function main() {
  const { values: args } = parseArgs({ options: {
    results: { type: "string" }, plan: { type: "string" }, parts: { type: "string" }, out: { type: "string" },
  } });
  const versions = JSON.parse(args.plan).map((version) => {
    const all = [], found = [], times = [];
    for (const part of JSON.parse(args.parts)) {
      const folder = path.join(args.results, `result-${version.key}-${part}`);
      const results = existsSync(folder)
        ? readdirSync(folder).filter((file) => file.endsWith(".json")).map((file) => JSON.parse(readFileSync(path.join(folder, file), "utf8"))) : [];
      all.push(...results);
      found.push(...problems(part, results));
      times.push({ part, minutes: Math.round(results.reduce((sum, result) => sum + (result.seconds ?? 0), 0) / 6) / 10 });
    }
    return { ...version, tests: merge(all), problems: found, times };
  });
  const text = render(versions);
  mkdirSync(args.out, { recursive: true });
  writeFileSync(path.join(args.out, "summary.md"), text);
  writeFileSync(path.join(args.out, "summary.json"), JSON.stringify(versions.map((v) => ({ ...v, tests: [...v.tests.values()] })), null, 1));
  console.log(text);
  process.exitCode = verdict(versions);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
