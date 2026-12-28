import { expect, it } from "vitest";
import { tooManyAttempts } from "./too-many-attempts";

const at = (h: number, min: number, s = 0) => new Date(2026, 11, 28, h, min, s).getTime();
const seconds = (n: number) => new Headers({ "retry-after": String(n) });
const limited = { code: "rate_limited", retryAt: new Date(at(17, 3, 50)).toISOString() };

it("counts the wait on the reader's own clock, whatever the server's says", () => {
  // The server's clock reads 17:00:00 and works again at 17:03:50, 230 seconds on.
  expect(tooManyAttempts(seconds(230), limited, at(17, 0, 0))).toBe("Too many sign-in attempts. Try again at 17:04.");
  // This browser is 20 seconds ahead: at its 17:04:00 the server still refuses.
  expect(tooManyAttempts(seconds(230), limited, at(17, 0, 20))).toBe("Too many sign-in attempts. Try again at 17:05.");
});

it("takes the server's time where the length of the wait is missing", () => {
  expect(tooManyAttempts(new Headers(), limited, at(17, 0))).toBe("Too many sign-in attempts. Try again at 17:04.");
});

it("says nothing without a time that can be read, nor for another refusal", () => {
  expect(tooManyAttempts(new Headers(), { code: "rate_limited" })).toBeNull();
  expect(tooManyAttempts(new Headers(), { code: "rate_limited", retryAt: "soon" })).toBeNull();
  expect(tooManyAttempts(seconds(5), { code: "invalid_credentials" })).toBeNull();
});
