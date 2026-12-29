import { describe, expect, it } from "vitest";
import type { WorkflowStep } from "../workflow-model";
import { buffer, stepOf } from "./canvas-fixtures";
import { copyWords, makesFirstCopy, ownCopy, writtenDataset } from "./whose-results";

/**
 * Whose results a run makes, on Lena's workflow as Jonas reads it, and on
 * one's own, where nothing is told apart. A step shows the reader's own
 * output when they have one, else Lena's.
 */

const LENA = { name: "Lena Brandt", sqlName: "lena" };
const JONAS = { name: "Jonas Weber", sqlName: "jonas_weber" };
const theirs = { owner: LENA, reader: "jonas_weber" };
const mine = { owner: JONAS, reader: "jonas_weber" };
const made = (runner: typeof LENA, name = "rates") => ({ id: `t_${runner.sqlName}`, name, runner });
const step = (over: Partial<WorkflowStep> = {}, name: unknown = "rates") => {
  const written = buffer("s", "roads");
  return stepOf({ ...written, parameters: { ...written.parameters, name } }, 0, { conditions: over.output ? ["current"] : ["never_run"], ...over });
};
const lenas = step({ output: made(LENA) });
const own = step({ output: made(JONAS), otherOutputs: [made(LENA)] });

describe("the dataset a run writes", () => {
  it("is the reader's own on somebody else's workflow, never the owner's the step shows", () => {
    expect(writtenDataset(step(), theirs)).toBe("jonas_weber.rates");
    expect(writtenDataset(lenas, theirs)).toBe("jonas_weber.rates");
    expect(writtenDataset(own, theirs)).toBe("jonas_weber.rates");
  });

  it("goes by the settings the next run uses, as the name is registered", () => {
    expect(writtenDataset(step({}, "District Rates"), theirs)).toBe("jonas_weber.district_rates");
    expect(writtenDataset(step({ proposedParameters: { input: "roads", name: "new_rates" } }), theirs)).toBe("jonas_weber.new_rates");
    // The owner's older name is not what the run writes.
    expect(writtenDataset(step({ output: made(LENA, "old_rates") }), theirs)).toBe("jonas_weber.rates");
    // The reader's own is: it keeps the name it was made with.
    expect(writtenDataset(step({ output: made(JONAS, "old_rates") }), theirs)).toBe("jonas_weber.old_rates");
  });

  it("is nothing while the step has no name", () => {
    for (const name of [null, "", "  "]) expect(writtenDataset(step({}, name), theirs)).toBe("");
  });

  it("reads as it did on one's own workflow, and where the owner or the reader is not known", () => {
    for (const whose of [mine, { owner: null, reader: "jonas_weber" }, { owner: LENA, reader: null }]) {
      expect(writtenDataset(step({ output: made(JONAS) }), whose)).toBe("rates");
      expect(writtenDataset(step({}, "District Rates"), whose)).toBe("District Rates");
    }
  });
});

describe("the first copy of a result", () => {
  const steps = [{ ...lenas, id: "a" }, { ...own, id: "b" }, { ...step(), id: "c" }];

  it("is made by a run of a step the reader has no output of", () => {
    expect(makesFirstCopy(["a"], steps, theirs)).toBe(true);
    expect(makesFirstCopy(["c"], steps, theirs)).toBe(true);
    expect(makesFirstCopy(["b", "a"], steps, theirs)).toBe(true);
    // Somebody added it since the page was read.
    expect(makesFirstCopy(["new"], steps, theirs)).toBe(true);
  });

  it("is not made where the reader has theirs, or by a run of one's own workflow", () => {
    expect(makesFirstCopy(["b"], steps, theirs)).toBe(false);
    expect(makesFirstCopy([], steps, theirs)).toBe(false);
    expect(makesFirstCopy(["a", "c", "new"], steps, mine)).toBe(false);
  });
});

describe("what the Output says of whose the result is", () => {
  it("says the reader's own copy, beside the owner's of the same name where they see it", () => {
    expect(ownCopy(own, theirs)).toEqual(made(JONAS));
    expect(copyWords(own, theirs, true)).toBe("Your own copy. Lena’s result has the same name and stays as it is.");
    // It is theirs with no run to offer too.
    expect(copyWords(own, theirs, false)).toBe("Your own copy. Lena’s result has the same name and stays as it is.");
    const alone = { ...own, otherOutputs: [made({ name: "Omar Haddad", sqlName: "omar" })] };
    expect(copyWords(alone, theirs, true)).toBe("Your own copy. Lena’s results stay as they are.");
  });

  it("says before the first run that one makes a copy, to whoever may run it", () => {
    expect(ownCopy(lenas, theirs)).toBeNull();
    expect(copyWords(lenas, theirs, true)).toBe("A run makes your own copy. Lena’s result stays as it is.");
    expect(copyWords(step({ conditions: ["output_unavailable"] }), theirs, true)).toBe("A run makes your own copy. Lena’s result stays as it is.");
    expect(copyWords(step(), theirs, true)).toBe("A run makes your own copy. Lena’s results stay as they are.");
    for (const s of [lenas, step()]) expect(copyWords(s, theirs, false)).toBeNull();
  });

  it("does not call a deleted copy the reader's, nor a deleted result the owner's", () => {
    expect(copyWords({ ...own, conditions: ["output_missing"] }, theirs, true)).toBe("A run makes your own copy. Lena’s result stays as it is.");
    expect(copyWords({ ...lenas, conditions: ["output_missing"] }, theirs, true)).toBe("A run makes your own copy. Lena’s results stay as they are.");
  });

  it("says nothing on one's own workflow", () => {
    expect(ownCopy(step({ output: made(JONAS) }), mine)).toBeNull();
    for (const s of [step(), step({ output: made(JONAS) }), step({ output: made(JONAS), otherOutputs: [made(LENA)] })]) expect(copyWords(s, mine, true)).toBeNull();
  });
});
