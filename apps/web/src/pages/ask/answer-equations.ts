import { readAnswerCodeFence, readAnswerDisplayMath } from '@knowpilot/shared';

export interface EquationReference {
  id: string;
  tag?: string;
}

export function equationLabels(source: string): Map<string, string | undefined> {
  const labels = new Map<string, string | undefined>();
  const rowLabels: string[] = [];
  let tag: string | undefined;
  let depth = 0;
  function finishRow() {
    for (const label of rowLabels) labels.set(label, tag);
    rowLabels.length = 0;
    tag = undefined;
  }

  const withoutComments = source.replace(/(?<!\\)%[^\r\n]*/gu, '');
  const commands = /(?<!\\)(?:\\(?<environment>begin|end)\{[a-z*]+\}|(?<row>\\\\)|\\(?<command>label|tag\*?)\{(?<value>[^{}]*)\})/giu;
  for (const { groups } of withoutComments.matchAll(commands)) {
    const { environment, row, command, value } = groups!;
    if (environment !== undefined) depth += environment === 'begin' ? 1 : -1;
    if (row !== undefined && depth <= 1) finishRow();
    if (command === 'label' && /^[\w:.-]+$/u.test(value!)) rowLabels.push(value!);
    if ((command === 'tag' || command === 'tag*') && /^[\w.:-]+$/u.test(value!)) tag = value;
  }
  finishRow();
  return labels;
}

export function answerEquations(text: string, prefix: string): ReadonlyMap<string, EquationReference> {
  const lines = text.split(/\r?\n/u);
  const refs = new Map<string, EquationReference>();
  const duplicates = new Set<string>();
  for (let i = 0; i < lines.length;) {
    const fence = readAnswerCodeFence(lines, i);
    const formula = fence === null ? readAnswerDisplayMath(lines, i)
      : fence.isMath ? { source: fence.code, end: fence.end } : null;
    if (formula === null) {
      i = fence?.end ?? i + 1;
      continue;
    }
    const id = 'kp-equation-' + prefix.replace(/[^a-z0-9_-]/giu, '') + '-' + i;
    for (const [label, tag] of equationLabels(formula.source)) {
      if (refs.has(label)) duplicates.add(label);
      refs.set(label, { id, ...(tag === undefined ? {} : { tag }) });
    }
    i = formula.end;
  }
  for (const label of duplicates) refs.delete(label);
  return refs;
}

export function prepareEquation(source: string, equations: ReadonlyMap<string, EquationReference>) {
  // KaTeX renders explicit tags in starred environments without inventing paper equation numbers.
  const rendered = source
    .replace(/(?<!\\)\\(begin|end)\{(equation|align|gather|multline)\}/gu, '\\$1{$2*}')
    .replace(/(?<!\\)\\label\{[\w:.-]+\}/gu, '')
    .replace(/(?<!\\)\\(eqref|ref)\{([\w:.-]+)\}/gu, (raw, command: string, label: string) => {
      const tag = equations.get(label)?.tag;
      return tag === undefined ? raw : '\\text{' + (command === 'eqref' ? '(' + tag + ')' : tag) + '}';
    });
  const body = rendered
    .replace(/(?<!\\)%[^\r\n]*/gu, '')
    .replace(/(?<!\\)\\(?:begin|end|tag\*?|phantom|hphantom|vphantom|text)\{[^{}]*\}/gu, (part) =>
      part.startsWith('\\text{') && !/^\\text\{\s*\}$/u.test(part) ? part : '')
    .replace(/(?:\\\\|[{}\s&]|\\[,;! ])/gu, '');
  return { rendered, missing: body === '' };
}
