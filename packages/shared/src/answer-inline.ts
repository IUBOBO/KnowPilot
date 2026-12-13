const INLINE_CODE_OR_MATH = [
  /\\(?<escaped>[*`\\$])/, /(?<ticks>`+)(?<code>[^`\r\n]+)\k<ticks>/,
  /\$\$(?<displayDollar>[^\r\n]+?)(?<!\\)\$\$/, /\\\[(?<displayBracket>[^\r\n]+?)(?<!\\)\\\]/,
  /\\\((?<paren>.+?)(?<!\\)\\\)/, /(?<!\$)\$(?![\s$])(?<dollar>(?:\\.|[^$\\\r\n])+?)(?<!\s)\$(?![\d$])/,
].map((part) => part.source).join('|');
const INLINE_MARKUP = /\\(?<ref>eqref|ref)\{(?<label>[\w:.-]+)\}|\*\*(?<strong>[^\r\n]+?)\*\*|(?<!\*)\*(?<emphasis>[^*\s][^*\r\n]*?)\*(?!\*)/u;
// Recognize scientific shorthand with a single variable or numeric base. Keep longer
// identifiers, file names and paths literal. Full expressions use TeX delimiters.
const BARE_SCRIPT = /(?<![\w./@\\^])(?<bare>(?:[a-zA-Zα-ωΑ-Ω]|\d+(?:\.\d+)?)(?:[_^](?:\{[a-zA-Zα-ωΑ-Ω0-9 +−=-]{1,32}\}|[+−-]?\d+|[a-zA-Zα-ωΑ-Ω])){1,2})(?![\w/^{}]|\.[a-zA-Z0-9])/u;
const SCRIPT_TAG = /<(?<scriptTag>sub|sup)>(?<scriptText>[^<>\[\]\r\n]{1,48})<\/\k<scriptTag>>/u;

export function answerInlineToken(includeMarkup = true): RegExp {
  const parts = includeMarkup
    ? [INLINE_CODE_OR_MATH, INLINE_MARKUP.source, BARE_SCRIPT.source, SCRIPT_TAG.source]
    : [INLINE_CODE_OR_MATH];
  return new RegExp(parts.join('|'), 'gu');
}

export function inlineFormulaSource(groups: Record<string, string | undefined>): string | undefined {
  return groups.displayDollar ?? groups.displayBracket ?? groups.paren ?? groups.dollar;
}
