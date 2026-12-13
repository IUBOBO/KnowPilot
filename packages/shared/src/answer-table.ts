import { answerInlineToken, inlineFormulaSource } from './answer-inline.ts';

interface AnswerTableRow {
  line: string;
  cells: readonly string[];
}

function splitTableRow(line: string, columns?: number) {
  if (!line.includes('|')) return null;
  const start = /^\s*\|/u.exec(line)?.[0].length ?? 0;
  const end = /(?<!\\)\|\s*$/u.exec(line)?.index ?? line.length;
  const row = line.slice(start, end);
  const structural = row.split(/(?<!\\)\|/u);
  if (columns === undefined || structural.length === columns) {
    return structural.length < 2 ? null : { cells: structural, start, end };
  }
  if (structural.length < columns) return null;

  // A complete formula or code span may contain extra pipes. Only recover it when the
  // structural split has surplus columns and protecting the literals restores the table width.
  const literals = [...row.matchAll(answerInlineToken(false))];
  const cells: string[] = [];
  let offset = 0;
  let literalIndex = 0;
  for (const pipe of row.matchAll(/(?<!\\)\|/gu)) {
    while (literals[literalIndex] && literals[literalIndex]!.index + literals[literalIndex]![0].length <= pipe.index) {
      literalIndex += 1;
    }
    if (literals[literalIndex] && literals[literalIndex]!.index <= pipe.index) continue;
    cells.push(row.slice(offset, pipe.index));
    offset = pipe.index + 1;
  }
  cells.push(row.slice(offset));
  return cells.length === columns ? { cells, start, end } : null;
}

/** Structural pipes are resolved before inline syntax, including dollar-delimited math. */
export function mapAnswerTableCells(line: string, columns: number, map: (cell: string) => string): string | null {
  const row = splitTableRow(line, columns);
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

function cellsOf(line: string, columns?: number): string[] | null {
  const row = splitTableRow(line, columns);
  return row?.cells.map((cell) => unescapeTableCell(cell.trim())) ?? null;
}

export function readAnswerTable(lines: readonly string[], start: number): {
  headers: readonly string[];
  rows: readonly AnswerTableRow[];
  end: number;
} | null {
  const separator = cellsOf(lines[start + 1] ?? '');
  if (separator === null || !separator.every((cell) => /^:?-{3,}:?$/u.test(cell))) return null;
  const headers = cellsOf(lines[start] ?? '', separator.length);
  if (headers === null ||
      headers.some((cell) => !cell || cell.length > 40 || /\[E\d+\]/u.test(cell))) return null;
  let end = start + 2;
  const rows: AnswerTableRow[] = [];
  for (; end < lines.length; end += 1) {
    const line = lines[end]!.trim();
    const cells = cellsOf(line, headers.length);
    if (cells === null) break;
    rows.push({ line, cells });
  }
  return rows.length > 0 ? { headers, rows, end } : null;
}
