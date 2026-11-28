import { contentDisposition, fileSafe } from "./content-disposition";
import { csvCell, csvTime, toCsv } from "./csv";

describe("csvCell", () => {
  it.each(["=1+1", "+1", "-1", "@SUM(A1)", "\tx", "\rx", '=HYPERLINK("http://x","y")'])(
    "keeps %j as text, never a formula",
    (value) => {
      const cell = csvCell(value);
      expect(cell.startsWith(`"'`)).toBe(true);
    },
  );

  it("leaves other text as it is, quoted, with inner quotes doubled", () => {
    expect(csvCell("สวัสดี")).toBe('"สวัสดี"');
    expect(csvCell('say "hi", ok')).toBe('"say ""hi"", ok"');
    expect(csvCell("a=b")).toBe('"a=b"');
    expect(csvCell("line\nbreak")).toBe('"line\nbreak"');
  });

  it("writes numbers and empty cells", () => {
    expect(csvCell(3)).toBe('"3"');
    expect(csvCell(-1)).toBe('"-1"');
    expect(csvCell(null)).toBe('""');
    expect(csvCell(undefined)).toBe('""');
  });
});

describe("toCsv", () => {
  it("starts with a byte order mark and ends every line with CRLF", () => {
    const csv = toCsv(["ชื่อ", "Word"], [["มิ้นท์", "=bad"]]);
    expect(csv).toBe('\uFEFF"ชื่อ","Word"\r\n"มิ้นท์","\'=bad"\r\n');
  });
});

describe("csvTime", () => {
  it("writes Thai time, which a spreadsheet reads as a date", () => {
    expect(csvTime(new Date("2026-11-27T07:05:03Z"))).toBe("2026-11-27 14:05:03");
    expect(csvTime(new Date("2026-11-27T17:00:00Z"))).toBe("2026-11-28 00:00:00");
  });
});

describe("contentDisposition", () => {
  it("sends the Thai name in UTF-8 and an ASCII fallback", () => {
    expect(contentDisposition("ModDeck บทที่ 1 (x).zip")).toBe(
      `attachment; filename="ModDeck _ 1 (x).zip"; ` +
        `filename*=UTF-8''ModDeck%20${encodeURIComponent("บทที่")}%201%20%28x%29.zip`,
    );
  });
});

describe("fileSafe", () => {
  it("drops characters Windows refuses in a file name", () => {
    expect(fileSafe('W03: a/b\\c*?"<>|  บทที่ 1')).toBe("W03 a b c บทที่ 1");
    expect(fileSafe(" :/ ")).toBe("session");
  });

  it("never cuts an emoji in half, so the header can be encoded", () => {
    const title = `${"x".repeat(79)}🎉 and more`;
    const name = fileSafe(title);
    expect(name).toBe(`${"x".repeat(79)}🎉`);
    expect(() => contentDisposition(`${name}.zip`)).not.toThrow();
  });
});
