// A Playwright reporter that writes one JSON file, which summary.mjs reads.
// Playwright's own JSON holds neither the steps of a test, from which a
// comparison with a stored picture is counted, nor the difference between a
// test that skipped itself and one that never got its turn.
import { writeFileSync } from "node:fs";
import path from "node:path";

const plain = (text) => String(text ?? "").replace(/\u001b\[[0-9;]*m/g, "");

/** The first lines of an error, enough to recognise it in a list. */
function short(error) {
  const lines = plain(error?.message ?? error?.value).split("\n").map((line) => line.trim()).filter(Boolean);
  return lines.slice(0, 6).join(" ").slice(0, 400);
}

/** How many comparisons with a stored picture a test asked for. */
function comparisons(steps) {
  let count = 0;
  for (const step of steps) {
    if (/toHaveScreenshot|toMatchSnapshot/.test(step.title)) count += 1;
    else count += comparisons(step.steps);
  }
  return count;
}

/** passed, failed, flaky, skipped, or "not run" when its turn never came:
 * an earlier test of its group failed, or the time was over. */
export function outcomeOf(test) {
  const ran = test.results.filter((result) => result.status !== "skipped" && result.status !== "interrupted");
  if (ran.length === 0) return test.results.length > 0 && test.expectedStatus === "skipped" ? "skipped" : "not run";
  const good = ran.filter((result) => result.status === test.expectedStatus).length;
  if (good === 0) return "failed";
  return good === ran.length ? "passed" : "flaky";
}

export default class SuiteReporter {
  #root; #tests; #errors = []; #started = Date.now();

  onBegin(config, suite) {
    this.#root = config.rootDir;
    this.#tests = suite.allTests();
  }

  onError(error) {
    this.#errors.push(short(error));
  }

  onEnd(result) {
    const tests = (this.#tests ?? []).map((test) => {
      const [, project, , ...titles] = test.titlePath();
      const outcome = outcomeOf(test);
      const bad = test.results.find((each) => each.error && each.status !== test.expectedStatus);
      const last = test.results.at(-1);
      return {
        file: path.relative(this.#root, test.location.file).split(path.sep).join("/"),
        line: test.location.line,
        project,
        title: titles.join(" › "),
        outcome,
        seconds: Math.round(test.results.reduce((sum, each) => sum + each.duration, 0) / 100) / 10,
        ...(outcome === "skipped" ? { reason: plain(test.annotations.concat(last.annotations ?? []).find((each) => /skip|fixme/.test(each.type))?.description ?? "") } : {}),
        ...(bad ? { error: short(bad.error), at: bad.error.location?.line } : {}),
        ...(last && comparisons(last.steps) ? { comparisons: comparisons(last.steps) } : {}),
      };
    });
    writeFileSync(process.env.BROWSER_SUITE_RESULT, JSON.stringify({
      status: result.status, seconds: Math.round((Date.now() - this.#started) / 1000), errors: this.#errors, tests,
    }));
  }

  printsToStdio() {
    return false;
  }
}
