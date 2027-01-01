import { describe, expect, it } from "vitest";
import { ERROR_CATALOGUE } from "@/lib/api/error-catalogue";
import { UNKNOWN_TABLE_MESSAGE } from "@/lib/query/engine-words";
import { failureReason, failureWords } from "./failure-reason";

describe("why a query failed, on its History card", () => {
  it.each([
    ["sql_error", UNKNOWN_TABLE_MESSAGE, "Failed: no such table"],
    ["sql_error", 'Binder Error: Referenced column "severty" not found in FROM clause!', "Failed: no such column"],
    ["sql_error", 'Binder Error: Values list "t" does not have a column named "nope"', "Failed: no such column"],
    ["sql_error", 'Binder Error: Table "roads" does not have a column named "nope"', "Failed: no such column"],
    ["sql_error", "Catalog Error: Scalar Function with name nofunction does not exist!", "Failed: no such function"],
    ["sql_error", "Catalog Error: Table Function with name nofunction does not exist!", "Failed: no such function"],
    ["sql_error", 'syntax error at or near "x"', "Failed: a mistake in the SQL"],
    ["sql_error", 'Parser Error: syntax error at end of input', "Failed: a mistake in the SQL"],
    ["sql_error", "unterminated string literal", "Failed: a mistake in the SQL"],
    ["sql_error", 'Conversion Error: Could not convert string "syntax error" to INT32', "Failed"],
    ["sql_error", "The query could not be completed.", "Failed"],
    ["query_result_too_large", ERROR_CATALOGUE.query_result_too_large, "Failed: too big to show"],
    ["query_timeout", ERROR_CATALOGUE.query_timeout, "Failed: took too long"],
    ["query_memory_exceeded", ERROR_CATALOGUE.query_memory_exceeded, "Failed: needed too much memory"],
    ["sql_rejected", "Only read-only SELECT queries are accepted.", "Failed: not allowed here"],
    ["internal", "Something went wrong.", "Failed"],
  ])("%s, %s: %s", (code, message, words) => expect(failureWords(code, failureReason(code, message))).toBe(words));

  it("says what the code alone tells of a run kept without a reason", () => {
    expect(failureWords("query_timeout", null)).toBe("Failed: took too long");
    expect(failureWords("sql_error", null)).toBe("Failed");
    expect(failureWords(null, null)).toBe("Failed");
    expect(failureWords("constructor", null)).toBe("Failed");
  });
});
