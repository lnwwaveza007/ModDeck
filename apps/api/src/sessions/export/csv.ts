/**
 * CSV for spreadsheets (F10 export). UTF-8 with a byte order mark and CRLF line ends, so Excel on
 * Windows reads Thai text as UTF-8; Google Sheets and Numbers take the same file.
 */

export type Cell = string | number | null | undefined;

const BOM = "\uFEFF";

// A spreadsheet runs a cell that starts with one of these as a formula: "=HYPERLINK(...)" typed
// as a nickname or a question must stay text (CSV injection, OWASP). Tab and carriage return are
// on the OWASP list too: some programs drop them and read what follows.
const FORMULA_START = /^[=+\-@\t\r]/;

/** One cell, always quoted. A number is written as is: only text can carry a formula. */
export function csvCell(value: Cell): string {
  if (value === null || value === undefined) return '""';
  if (typeof value === "number") return `"${value}"`;
  const text = FORMULA_START.test(value) ? `'${value}` : value;
  return `"${text.replaceAll('"', '""')}"`;
}

/** A whole file: the header row, then the rows, each line ended by CRLF. */
export function toCsv(header: readonly string[], rows: readonly (readonly Cell[])[]): string {
  const lines = [header, ...rows].map((row) => row.map(csvCell).join(","));
  return `${BOM}${lines.join("\r\n")}\r\n`;
}

const bangkok = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Bangkok",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

/** "2026-11-27 14:05:03" in Thai time: a spreadsheet reads it as a date and time. */
export const csvTime = (at: Date): string => bangkok.format(at);
