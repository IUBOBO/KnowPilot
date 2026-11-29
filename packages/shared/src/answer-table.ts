import { answerInlineToken, mapAnswerProse } from './answer-math.ts';

interface AnswerTableRow {
  line: string;
  cells: readonly string[];
}

function cellsOf(line: string): string[] | null {
  const text = line.trim();
  if (!text.startsWith('|') || !text.endsWith('|')) return null;
  const row = text.slice(1, -1);
  const tokens = [...row.matchAll(answerInlineToken(false))];
  const cells: string[] = [];
  let start = 0;
  let tokenIndex = 0;
  for (const pipe of row.matchAll(/(?<!\\)\|/gu)) {
    while (tokens[tokenIndex] !== undefined && tokens[tokenIndex]!.index + tokens[tokenIndex]![0].length <= pipe.index) {
      tokenIndex += 1;
    }
    if (tokens[tokenIndex] !== undefined && tokens[tokenIndex]!.index <= pipe.index) continue;
    cells.push(row.slice(start, pipe.index));
    start = pipe.index + 1;
  }
  cells.push(row.slice(start));
  return cells.length > 1 ? cells.map((cell) => mapAnswerProse(cell.trim(), (prose) => prose.replace(/\\\|/gu, '|'))) : null;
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
