/**
 * CSV building for client-side exports. Only the header row is meant to be localized;
 * data cells must stay machine-readable (ISO timestamps, raw numbers, enum ids).
 *
 * - "minimal" quoting quotes a field only when it contains a comma, quote, CR or LF;
 *   "all" quotes every field. Inner quotes are always doubled.
 * - A UTF-8 BOM is prepended only when the content contains a non-ASCII character, so
 *   spreadsheet apps decode non-Latin headers/data correctly while all-ASCII output
 *   stays byte-identical to a BOM-less file.
 */
export type CsvQuoting = "minimal" | "all";

export const UTF8_BOM = "\uFEFF";

export function escapeCsvField(value: unknown, quoting: CsvQuoting = "minimal"): string {
  const s = String(value ?? "");
  if (quoting === "all" || /[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

const NON_ASCII = /[^\x00-\x7F]/;

export function withBomIfNonAscii(content: string): string {
  return NON_ASCII.test(content) ? UTF8_BOM + content : content;
}

export function toCsv(
  rows: readonly (readonly unknown[])[],
  headers: readonly string[],
  options: { quoting?: CsvQuoting; newline?: string } = {},
): string {
  const { quoting = "minimal", newline = "\r\n" } = options;
  const line = (cells: readonly unknown[]) => cells.map((c) => escapeCsvField(c, quoting)).join(",");
  return withBomIfNonAscii([line(headers), ...rows.map(line)].join(newline));
}
