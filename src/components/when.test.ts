import { describe, expect, it } from "vitest";
import { formatClock, formatClockFrom, formatClockSeconds, formatDay, formatExactTime, formatRelativeTime } from "./when";

/** Local times, so the answers hold in every time zone the tests run in. */
const at = (y: number, m: number, d: number, h = 0, min = 0, s = 0, ms = 0) => new Date(y, m - 1, d, h, min, s, ms);
const MOMENT = at(2026, 12, 28, 16, 49, 1);

describe("a day, a time and both", () => {
  it("writes the day first and the month in words", () => {
    expect(formatDay(MOMENT.toISOString())).toBe("28 Dec 2026");
    expect(formatDay(at(2027, 1, 4).toISOString())).toBe("4 Jan 2027");
  });

  it("gives every month three letters, September too", () => {
    expect(Array.from({ length: 12 }, (_, i) => formatDay(at(2026, i + 1, 9).getTime()).split(" ")[1]))
      .toEqual(["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]);
  });

  it("writes the time on 24 hours, with seconds only for a log", () => {
    expect(formatClock(MOMENT.getTime())).toBe("16:49");
    expect(formatClock(at(2026, 12, 28, 0, 5).getTime())).toBe("00:05");
    expect(formatClockSeconds(MOMENT.toISOString())).toBe("16:49:01");
    expect(formatExactTime(MOMENT.toISOString())).toBe("28 Dec 2026, 16:49");
  });

  it("writes nothing for a time that cannot be read", () => {
    for (const write of [formatDay, formatClock, formatClockSeconds, formatClockFrom, formatExactTime, formatRelativeTime]) expect(write("not a date")).toBe("");
  });
});

describe("the time from which something works again", () => {
  it("is the next full minute, never an earlier one", () => {
    expect(formatClockFrom(at(2026, 12, 28, 17, 3, 17).toISOString())).toBe("17:04");
    expect(formatClockFrom(at(2026, 12, 28, 17, 3, 0, 1).toISOString())).toBe("17:04");
    expect(formatClockFrom(at(2026, 12, 28, 23, 59, 30).toISOString())).toBe("00:00");
  });

  it("stays when it is a full minute", () => {
    expect(formatClockFrom(at(2026, 12, 28, 17, 3).toISOString())).toBe("17:03");
  });
});

describe("how long ago", () => {
  const now = MOMENT.getTime(), SECOND = 1000, MINUTE = 60 * SECOND, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
  const ago = (ms: number) => formatRelativeTime(new Date(now - ms).toISOString(), now);

  it.each([
    [0, "just now"], [59 * SECOND, "just now"],
    [MINUTE, "1 min ago"], [59 * MINUTE + 59 * SECOND, "59 min ago"],
    [HOUR, "1 h ago"], [23 * HOUR + 59 * MINUTE, "23 h ago"],
    [DAY, "yesterday"], [2 * DAY - SECOND, "yesterday"],
    [2 * DAY, "2 d ago"], [7 * DAY - SECOND, "6 d ago"],
  ])("%d ms ago reads %s", (ms, words) => {
    expect(ago(ms)).toBe(words);
  });

  it("gives the day itself from a week on", () => {
    expect(ago(7 * DAY)).toBe(formatDay(now - 7 * DAY));
    expect(formatRelativeTime(at(2026, 12, 14, 16, 49, 1).toISOString(), now)).toBe("14 Dec 2026");
  });

  it("reads a clock that runs ahead as just now", () => {
    expect(ago(-5 * MINUTE)).toBe("just now");
  });
});
