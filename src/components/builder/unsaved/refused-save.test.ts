import { expect, it } from "vitest";
import { refusalReason, refusedAct, whyRefused } from "./refused-save";

const answer = (status: number, message: string) => Response.json({ error: { code: "x", message } }, { status });

it("gives the server's reason where it has one, as a sentence, and else that it had a problem", async () => {
  const said = async (response: Response) => whyRefused(await refusalReason(response));
  expect(await said(answer(400, "legendTitle is too long."))).toBe("legendTitle is too long.");
  // A reason without its stop, as the query engine gives them.
  expect(await said(answer(400, "Unknown column a"))).toBe("Unknown column a.");
  expect(await said(answer(500, "boom"))).toBe("The server had a problem.");
});

it("gives the advice of a server whose disk is full", async () => {
  const full = "This instance's storage is full: 0 MB free of 40 GB. Delete datasets or maps you no longer need, or ask an admin to free space.";
  expect(whyRefused(await refusalReason(answer(507, full)))).toBe(full);
});

it("says of an act on a layer why it was refused", async () => {
  expect(await refusedAct(answer(403, "Only Lena can delete this map."), "Couldn’t delete Collisions")).toEqual({ title: "Couldn’t delete Collisions", text: "Only Lena can delete this map." });
  expect((await refusedAct(answer(500, "boom"), "t")).text).toBe("The server had a problem. Try again.");
});
