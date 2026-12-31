#!/usr/bin/env node
// Writes what the workflow's other jobs need to know, as job outputs: the
// versions to test, each pinned to its commit so that every job tests the
// same one, and the parts the suite is split into.
//
//   VERSION=main COMPARE_WITH=v0.13.0 SHARDS=12 node plan.mjs >> "$GITHUB_OUTPUT"
import { execFileSync } from "node:child_process";
import { parts } from "./setups.mjs";

const names = [process.env.VERSION, process.env.COMPARE_WITH].map((name) => name?.trim()).filter(Boolean);
if (names.length === 0) throw new Error("Name a version to test: a branch, a tag or a commit");
const versions = names.map((name, i) => {
  if (!/^[\w./+-]+$/.test(name) || name.includes("..")) throw new Error(`Not the name of a version: ${name}`);
  const sha = execFileSync("gh", ["api", `repos/${process.env.GITHUB_REPOSITORY}/commits/${name}`, "--jq", ".sha"], { encoding: "utf8" }).trim();
  return { key: "ab"[i], name, sha };
});
console.error(versions.map(({ name, sha }) => `${name} is ${sha}`).join("\n"));
console.log(`versions=${JSON.stringify(versions)}`);
console.log(`parts=${JSON.stringify(parts(Number(process.env.SHARDS)))}`);
