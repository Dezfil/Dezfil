import { describe, expect, it } from "vitest";
import { attachment, attachmentName, downloadName } from "./download-name";

describe("a download's file name", () => {
  it.each([
    ["Zählstellen Übersicht Straßen", "Zählstellen Übersicht Straßen.csv"],
    // The way macOS stores it: composed, so it is the same file everywhere.
    ["Übung".normalize("NFD"), "Übung.csv"],
    ["北京 地铁", "北京 地铁.csv"],
    ["Карта города", "Карта города.csv"],
    ["نقشهٔ می‌خواهم", "نقشهٔ می‌خواهم.csv"],
    ["हिन्दी नक्शा", "हिन्दी नक्शा.csv"],
    ["Übersicht Räder / 2026", "Übersicht Räder 2026.csv"],
    ["My rows_v1.2-b", "My rows_v1.2-b.csv"],
    ['a"b;c\\d\r\nSet-Cookie: x=1', "a b c d Set-Cookie x 1.csv"],
    ["../../etc/passwd", "etc passwd.csv"],
    ["evil\u202Egnp.exe", "evil gnp.exe.csv"],
    ["half \uD83D surrogate", "half surrogate.csv"],
    ["!!!", "layer.csv"],
    ["", "layer.csv"],
  ])("%j", (name, file) => {
    expect(downloadName(name, "csv", "layer")).toBe(file);
  });

  it("is short enough for a file system, cut between letters", () => {
    const name = downloadName("ü".repeat(500), "csv", "layer");
    expect(name).toBe(`${"ü".repeat(100)}.csv`);
    expect(downloadName("北".repeat(500), "csv", "layer")).toBe(`${"北".repeat(66)}.csv`);
  });
});

describe("the attachment header", () => {
  it("is the plain form alone where that says everything", () => {
    expect(attachment("My rows.csv")).toBe('attachment; filename="My rows.csv"');
  });

  it("carries a plain name for old programs and the real one beside it", () => {
    expect(attachment("Zählstellen Straße.csv"))
      .toBe("attachment; filename=\"Zahlstellen Strasse.csv\"; filename*=UTF-8''Z%C3%A4hlstellen%20Stra%C3%9Fe.csv");
    expect(attachment("北京 A.csv")).toBe("attachment; filename=\"__ A.csv\"; filename*=UTF-8''%E5%8C%97%E4%BA%AC%20A.csv");
  });

  it("cannot be broken out of, whatever the name", () => {
    for (const hostile of ['x"; evil="1.csv', "x\r\nSet-Cookie: a=b.csv", "x\\.csv", "x\u0000.csv", "é';--.csv", "\uD83D.csv"]) {
      const value = attachment(hostile);
      expect(value).toMatch(/^attachment; filename="[A-Za-z0-9._ -]+"(; filename\*=UTF-8''[A-Za-z0-9._%-]+)?$/);
      // A header a response takes at all.
      expect(new Headers({ "content-disposition": value }).get("content-disposition")).toBe(value);
    }
  });

  it("is read back by whoever saves the answer", () => {
    for (const name of ["My rows.csv", "Zählstellen Straße.csv", "北京 A.csv"]) expect(attachmentName(attachment(name))).toBe(name);
    expect(attachmentName('attachment; filename="Stations.parquet"')).toBe("Stations.parquet");
    expect(attachmentName("attachment; filename=\"a.csv\"; filename*=UTF-8''%E0%A4%A")).toBe("a.csv");
    expect(attachmentName("attachment")).toBeNull();
    expect(attachmentName(null)).toBeNull();
  });
});
