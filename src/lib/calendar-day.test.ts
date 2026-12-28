import { afterEach, describe, expect, it, vi } from "vitest";
import { dayInWords, writtenDate } from "./calendar-day";

afterEach(() => { vi.unstubAllEnvs(); });

describe("a day in words", () => {
  it("writes the day first and gives every month three letters", () => {
    expect(dayInWords(2026, 11, 28)).toBe("28 Dec 2026");
    expect(Array.from({ length: 12 }, (_, month) => dayInWords(2026, month, 1).split(" ")[1]))
      .toEqual(["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]);
  });

  it.each(["America/Los_Angeles", "UTC", "Pacific/Auckland"])("keeps a written date's day in %s", (zone) => {
    vi.stubEnv("TZ", zone);
    expect(writtenDate("2026-12-28")).toBe("28 Dec 2026");
    expect(writtenDate("2026-01-03")).toBe("3 Jan 2026");
  });

  it("writes as much of a date as there is, and gives back what is none", () => {
    expect(writtenDate("2021")).toBe("2021");
    expect(writtenDate("2026-10")).toBe("Oct 2026");
    expect(writtenDate("2026-13")).toBe("2026-13");
    expect(writtenDate("2023 to 2026")).toBe("2023 to 2026");
  });
});
