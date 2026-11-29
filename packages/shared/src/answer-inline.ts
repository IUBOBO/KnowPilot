const INLINE_CODE_OR_MATH = [
  /\\(?<escaped>[*`\\$])/, /(?<ticks>`+)(?<code>[^`\r\n]+)\k<ticks>/,
  /\$\$(?<displayDollar>[^\r\n]+?)(?<!\\)\$\$/, /\\\[(?<displayBracket>[^\r\n]+?)(?<!\\)\\\]/,
  /\\\((?<paren>.+?)(?<!\\)\\\)/, /(?<!\$)\$(?![\s$])(?<dollar>(?:\\.|[^$\\\r\n])+?)(?<!\s)\$(?![\d$])/,
].map((part) => part.source).join('|');
const INLINE_MARKUP = /\\(?<ref>eqref|ref)\{(?<label>[\w:.-]+)\}|\*\*(?<strong>[^\r\n]+?)\*\*|(?<!\*)\*(?<emphasis>[^*\s][^*\r\n]*?)\*(?!\*)/u;

export function answerInlineToken(includeMarkup = true): RegExp {
  return new RegExp(includeMarkup ? INLINE_CODE_OR_MATH + '|' + INLINE_MARKUP.source : INLINE_CODE_OR_MATH, 'gu');
}

export function inlineFormulaSource(groups: Record<string, string | undefined>): string | undefined {
  return groups.displayDollar ?? groups.displayBracket ?? groups.paren ?? groups.dollar;
}
