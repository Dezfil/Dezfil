import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { expect, it, vi } from "vitest";

// Exercise the journey's actual waits with a response whose body is gone, as a
// browser drops one that the page has read or left behind at a reload. The
// waits may take the status alone. This does not launch a browser.
const text = readFileSync("e2e/account-deletion.spec.ts", "utf8");
const source = ts.createSourceFile("account-deletion.spec.ts", text, ts.ScriptTarget.Latest, true);
const compiled = (code: string) => ts.transpileModule(code, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
let helper = "";
const waits: { name: string; code: string; method: string; pathname: string }[] = [];
function visit(node: ts.Node) {
  if (ts.isVariableDeclaration(node) && node.initializer && ts.isIdentifier(node.name)) {
    const { initializer, name } = node;
    if (name.text === "answered") { helper = compiled(`const answered = ${initializer.getText(source)};`); return; }
    if (ts.isCallExpression(initializer) && initializer.expression.getText(source) === "answered") {
      const finishing = name.text === "retried";
      waits.push({
        name: `${name.text}:${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1}`,
        code: compiled(initializer.getText(source)),
        method: finishing ? "POST" : "DELETE", pathname: finishing ? "/api/users/deletions/deletion/finish" : "/api/users/target",
      });
      return;
    }
  }
  ts.forEachChild(node, visit);
}
visit(source);

it("covers all three acceptance waits and the continuation wait, and no wait goes another way", () => {
  expect(waits.map(({ name }) => name.split(":")[0])).toEqual(["accepted", "accepted", "accepted", "retried"]);
  expect(text.match(/waitForResponse/g)).toHaveLength(1);
});
for (const httpStatus of [200, 202]) it.each(waits)(`$name takes HTTP ${httpStatus} from an answer whose body is gone`, async ({ code, method, pathname }) => {
  const arriving = Promise.withResolvers<object>();
  const gone = vi.fn(async () => { throw new Error("No data found for resource"); });
  const response = {
    url: () => `http://instance.test${pathname}`, request: () => ({ method: () => method }), status: () => httpStatus,
    json: gone, text: gone, body: gone,
  };
  const waitForResponse = vi.fn((matches: (value: typeof response) => boolean) => {
    expect(matches(response)).toBe(true);
    expect(matches({ ...response, url: () => "http://instance.test/api/users/unrelated" })).toBe(false);
    expect(matches({ ...response, request: () => ({ method: () => "GET" }) })).toBe(false);
    return arriving.promise;
  });
  const captured = runInNewContext(`${helper}\n${code}`, { page: { waitForResponse }, URL, target: { id: "target" }, empty: { id: "target" }, id: "deletion" });
  expect(waitForResponse).toHaveBeenCalledTimes(1);
  arriving.resolve(response);
  expect(await captured).toBe(httpStatus);
  expect(gone).not.toHaveBeenCalled();
});
