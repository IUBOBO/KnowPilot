export function exactQuoteRange(text: string, quote: string | undefined): readonly [number, number] | null {
  const target = quote?.replace(/\s+/gu, '');
  if (!target || target.length > text.length) return null;

  // KMP over non-whitespace UTF-16 units. Prefix lengths preserve overlapping matches.
  const prefix = new Uint32Array(target.length);
  for (let i = 1, length = 0; i < target.length; i++) {
    while (length && target[i] !== target[length]) length = prefix[length - 1]!;
    if (target[i] === target[length]) length++;
    prefix[i] = length;
  }

  const offsets = new Uint32Array(target.length);
  let slot = 0;
  let matched = 0;
  let result: readonly [number, number] | null = null;
  for (let i = 0; i < text.length; i++) {
    if (!matched) {
      i = text.indexOf(target[0]!, i);
      if (i < 0) break;
    }
    const char = text[i]!;
    if (/\s/u.test(char)) continue;
    offsets[slot] = i;
    slot = (slot + 1) % target.length;
    while (matched && char !== target[matched]) matched = prefix[matched - 1]!;
    if (char === target[matched]) matched++;
    if (matched === target.length) {
      if (result) return null;
      result = [offsets[slot]!, i + 1];
      matched = prefix[matched - 1]!;
    }
  }
  return result;
}
export function HighlightedText({text,range}:{text:string;range:readonly[number,number]|null}){
 return range===null?<>{text}</>:<>{text.slice(0,range[0])}<mark>{text.slice(...range)}</mark>{text.slice(range[1])}</>;
}
