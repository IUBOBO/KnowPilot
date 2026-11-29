import { answerInlineToken, inlineFormulaSource } from './answer-inline.ts';

interface AnswerTableRow {
  line: string;
  cells: readonly string[];
}

function splitTableRow(line: string) {
  if (!/^\s*\|.*(?<!\\)\|\s*$/u.test(line)) return null;
  const start = line.indexOf('|') + 1;
  const end = line.lastIndexOf('|');
  const cells = line.slice(start, end).split(/(?<!\\)\|/u);
  return cells.length < 2 ? null : { cells, start, end };
}

/** Structural pipes are resolved before inline syntax, including dollar-delimited math. */
export function mapAnswerTableCells(line: string, map: (cell: string) => string): string | null {
  const row = splitTableRow(line);
  return row === null ? null : line.slice(0, row.start) + row.cells.map(map).join('|') + line.slice(row.end);
}

function unescapeTableCell(text: string): string {
  let end = 0;
  let result = '';
  for (const token of text.matchAll(answerInlineToken(false))) {
    if (inlineFormulaSource(token.groups!) === undefined) continue;
    result += text.slice(end, token.index).replace(/\\\|/gu, '|') + token[0];
    end = token.index + token[0].length;
  }
  return result + text.slice(end).replace(/\\\|/gu, '|');
}

function cellsOf(line: string): string[] | null {
  const row = splitTableRow(line);
  return row?.cells.map((cell) => unescapeTableCell(cell.trim())) ?? null;
}

export function readAnswerTable(lines: readonly string[], start: number): {
  headers: readonly string[];
  rows: readonly AnswerTableRow[];
  end: number;
} | null {
  const headers = cellsOf(lines[start] ?? '');
  const separator = cellsOf(lines[start + 1] ?? '');
  if (headers === null || separator?.length !== headers.length ||
      !separator.every((cell) => /^:?-{3,}:?$/u.test(cell)) ||
      headers.some((cell) => !cell || cell.length > 40 || /\[E\d+\]/u.test(cell))) return null;
  let end = start + 2;
  const rows: AnswerTableRow[] = [];
  for (; end < lines.length; end += 1) {
    const line = lines[end]!.trim();
    const cells = cellsOf(line);
    if (cells?.length !== headers.length) break;
    rows.push({ line, cells });
  }
  return rows.length > 0 ? { headers, rows, end } : null;
}
