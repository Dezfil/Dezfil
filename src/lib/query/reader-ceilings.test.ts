import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { RemoteInstance } from "@/lib/engine/remote";
import { bytesSent } from "@/lib/test-support/engine-answers";
import { testAccountScope } from "@/lib/test-support/accounts";
import { boundedEvaluation } from "./bounded";
import { executeQuery } from "./execute";
import { buildInlineAnswer } from "./render-features";
import { buildInlineText } from "./render-text";

/**
 * A value that its reader refuses stays in the engine's process: what the
 * server is sent for it is small, and the refusal is the reader's own.
 */
let answers: unknown[];
beforeEach(() => {
  answers = [];
  const ask = RemoteInstance.prototype.ask;
  vi.spyOn(RemoteInstance.prototype, "ask").mockImplementation(async function (this: RemoteInstance, ...args) {
    const answer = await ask.apply(this, args);
    answers.push(answer);
    return answer as never;
  });
});
afterEach(() => { vi.restoreAllMocks(); });

const LONG = "repeat('z', 20000000)";
const rows = (value: string) => ({ from: `(SELECT ST_Point(1, 2) AS g, ${value} AS v) AS q`, geometry: "g", properties: ["v"] });

it.each([["a text", LONG], ["a text in a list", `['a', ${LONG}]`], ["a text in a map", `MAP {'k': ${LONG}}`]])("the SQL result: %s", async (_, value) => {
  await expect(executeQuery(testAccountScope(), `SELECT ${value} AS v`)).rejects.toMatchObject({ code: "query_result_too_large" });
  expect(bytesSent(answers)).toBeLessThan(100_000);
});

it.each([["a text", LONG], ["a text in a list", `['a', ${LONG}]`]])("a layer's features: %s", async (_, value) => {
  await expect(boundedEvaluation((conn) => buildInlineAnswer(conn, rows(value), (features) => features, 1_000_000), { scope: testAccountScope() }))
    .rejects.toMatchObject({ code: "render_bytes_exceeded" });
  expect(bytesSent(answers)).toBeLessThan(100_000);
});

it("a layer's features: a row too heavy as a whole is refused by the layer's limit", async () => {
  // Over what a row may weigh, though none of its values is over the limit.
  await expect(boundedEvaluation((conn) => buildInlineAnswer(conn, rows("list_transform(range(160), i -> repeat('z', 900000))"), (features) => features, 1_000_000), { scope: testAccountScope() }))
    .rejects.toMatchObject({ code: "render_bytes_exceeded" });
  expect(bytesSent(answers)).toBeLessThan(100_000);
});

it("a layer's text", async () => {
  await expect(boundedEvaluation((conn) => buildInlineText(conn, rows(LONG), (features) => ({ features }), 1_000_000), { scope: testAccountScope() }))
    .rejects.toMatchObject({ code: "render_bytes_exceeded" });
  expect(bytesSent(answers)).toBeLessThan(100_000);
});
