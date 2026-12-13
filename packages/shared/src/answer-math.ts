import { answerInlineToken, inlineFormulaSource } from './answer-inline.ts';
import { mapAnswerTableCells, readAnswerTable } from './answer-table.ts';

export { answerInlineToken } from './answer-inline.ts';

const CODE_FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/u;
const DISPLAY_OPEN = /^[ \t]*(\$\$|\\\[|\\begin\{((?:equation|align|gather|multline|aligned|gathered|cases|[pbBvV]?matrix)\*?)\}|\[)/u;

export function readAnswerCodeFence(lines: readonly string[], start: number) {
  const opening = CODE_FENCE.exec(lines[start] ?? '');
  if (opening === null) return null;
  const marker = opening[1]!;
  let end = start + 1;
  for (; end < lines.length; end += 1) {
    const closing = CODE_FENCE.exec(lines[end]!);
    if (closing !== null && closing[1]!.startsWith(marker) && closing[2]!.trim() === '') break;
  }
  return {
    code: lines.slice(start + 1, end).join('\n'),
    isMath: opening[2]!.trim() === 'math' && end < lines.length,
    end: end + 1,
  };
}

export const MAX_ANSWER_FORMULA_LENGTH = 4000;

function unescapedIndex(text: string, marker: string, offset: number): number {
  for (let index = text.indexOf(marker, offset); index >= 0; index = text.indexOf(marker, index + marker.length)) {
    let before = index;
    while (text[before - 1] === '\\') before -= 1;
    if ((index - before) % 2 === 0) return index;
  }
  return -1;
}

export function readAnswerDisplayMath(lines: readonly string[], start: number) {
  const first = lines[start] ?? '';
  const opening = DISPLAY_OPEN.exec(first);
  if (opening === null) return null;
  const [, delimiter, environment] = opening;
  if (delimiter === '[' && !/^\s*\[\s*(?:\\[A-Za-z]+|$)/u.test(first)) return null;
  const close = environment !== undefined ? '\\end{' + environment + '}' : delimiter === '$$' ? '$$' : delimiter === '[' ? ']' : '\\]';
  const body: string[] = [];
  let depth = 1;
  for (let line = start; line < lines.length; line += 1) {
    const text = lines[line]!;
    if (line !== start && CODE_FENCE.test(text)) break;
    let offset = line === start ? opening[0].length : 0;
    for (;;) {
      const end = unescapedIndex(text, close, offset);
      const nested = environment !== undefined ? unescapedIndex(text, delimiter!, offset) : -1;
      if (nested !== -1 && (end === -1 || nested < end)) {
        depth += 1;
        offset = nested + delimiter!.length;
        continue;
      }
      if (end === -1) break;
      depth -= 1;
      offset = end + close.length;
      if (depth !== 0) continue;
      const tail = text.slice(offset);
      const raw = [...body, text.slice(0, offset)].join('\n').trimStart();
      const source = environment !== undefined ? raw : raw.slice(delimiter!.length, -close.length).trim();
      // Allow plain brackets for standalone LaTeX only, without turning prose or links into math.
      if (delimiter === '[' && (tail.trim() !== '' || !/\\[A-Za-z]+/u.test(source))) return null;
      return { source, raw, tail, end: line + 1 };
    }
    body.push(text);
  }
  return null;
}

/** Apply citation transforms to visible prose while preserving code and formula literals. */
export function mapAnswerProse(text: string, map: (prose: string) => string, onMath?: (source: string) => void): string {
  function inline(line: string): string {
    let result = '';
    let end = 0;
    for (const token of line.matchAll(answerInlineToken())) {
      result += map(line.slice(end, token.index));
      const { strong, emphasis } = token.groups!;
      const formula = inlineFormulaSource(token.groups!);
      if (formula !== undefined) onMath?.(formula);
      result += strong !== undefined ? '**' + inline(strong) + '**'
        : emphasis !== undefined ? '*' + inline(emphasis) + '*' : token[0];
      end = token.index + token[0].length;
    }
    return result + map(line.slice(end));
  }

  const lines = text.split(/\r?\n/u);
  const result: string[] = [];
  for (let i = 0; i < lines.length;) {
    const fence = readAnswerCodeFence(lines, i);
    if (fence !== null) {
      if (fence.isMath) onMath?.(fence.code);
      result.push(...lines.slice(i, fence.end));
      i = fence.end;
      continue;
    }
    const math = readAnswerDisplayMath(lines, i);
    if (math === null) {
      const table = lines[i]!.includes('|') ? readAnswerTable(lines, i) : null;
      if (table === null) {
        result.push(inline(lines[i++]!));
      } else {
        for (; i < table.end; i += 1) {
          const line = lines[i]!;
          result.push(mapAnswerTableCells(line, table.headers.length, inline) ?? line);
        }
      }
    } else {
      onMath?.(math.source);
      result.push(...lines.slice(i, math.end - 1));
      const last = lines[math.end - 1]!;
      result.push(last.slice(0, last.length - math.tail.length) + inline(math.tail));
      i = math.end;
    }
  }
  const breaks = text.match(/\r?\n/gu) ?? [];
  return result.map((line, index) => line + (breaks[index] ?? '')).join('');
}
