import type { PDFPageProxy } from 'pdfjs-dist';

type TextItems = Awaited<ReturnType<PDFPageProxy['getTextContent']>>['items'];
type PdfOperators = typeof import('pdfjs-dist')['OPS'];
type Bounds = readonly [number, number, number, number];

interface Glyphs {
  index: number;
  text: string;
  x: number;
  right: number;
  y: number;
}

export interface PdfFraction {
  start: number;
  end: number;
  number: string;
  text: string;
  source: 'pdf-native-geometry';
  bounds: Bounds;
}

const numberPattern = /^\((\d{1,3})\)$/u;
const termPattern = /^[A-Za-z0-9]+(?:[+-][A-Za-z0-9]+)*$/u;

function readingOrder(items: readonly Glyphs[]): Glyphs[] {
  return [...items].sort((a, b) => a.x - b.x);
}

function terms(items: readonly Glyphs[]) {
  const ordered = readingOrder(items);
  const text = ordered.map((item) => item.text).join('').replace(/\s+/gu, '');
  const first = ordered[0];
  if (first === undefined || !termPattern.test(text) || items.some((item) => Math.abs(item.y - first.y) > 1)) return null;
  return { text, left: first.x, right: Math.max(...ordered.map((item) => item.right)), y: first.y };
}

function horizontalRule(path: ArrayLike<number>, bounds: Bounds, stroked: boolean): boolean {
  const [x0, y0, x1, y1] = bounds;
  if (stroked) {
    return path.length === 6 && path[0] === 0 && path[3] === 1 && path[2] === path[5] &&
      Math.min(path[1]!, path[4]!) === x0 && Math.max(path[1]!, path[4]!) === x1;
  }
  if (path.length !== 13 || path[0] !== 0 || path[3] !== 1 || path[6] !== 1 ||
      path[9] !== 1 || path[12] !== 3 || y0 === y1) return false;
  // PDF.js encodes a solid rectangle as four alternating horizontal/vertical edges and a close.
  const corners = [1, 4, 7, 10].map((i) => [path[i]!, path[i + 1]!]);
  return new Set(corners.map(([x, y]) => x + ',' + y)).size === 4 && corners.every(([x, y], i) => {
    const [nextX, nextY] = corners[(i + 1) % 4]!;
    return (x === x0 || x === x1) && (y === y0 || y === y1) && (x === nextX || y === nextY);
  });
}

/** Reconstruct only a numbered, single fraction backed by its original glyphs and a drawn bar. */
export async function readPdfFractions(page: PDFPageProxy, items: TextItems, ops: PdfOperators): Promise<PdfFraction[]> {
  const glyphs: Glyphs[] = items.flatMap((item, index) => {
    if (!('str' in item) || item.str.trim() === '' || item.transform[1] !== 0 || item.transform[2] !== 0) return [];
    const x = item.transform[4]!;
    const y = item.transform[5]!;
    return [{ index, text: item.str, x, y, right: x + item.width }];
  });
  const candidates = glyphs.flatMap((tag) => {
    const number = numberPattern.exec(tag.text.trim())?.[1];
    if (number === undefined) return [];
    const lhs = readingOrder(glyphs.filter((item) => Math.abs(item.y - tag.y) < 1.5 && item.x < tag.x));
    const name = lhs.map((item) => item.text).join('').replace(/\s+/gu, '').match(/^([A-Za-z][A-Za-z0-9]{0,15})=$/u)?.[1];
    if (name === undefined) return [];
    const pivot = lhs.at(-1)!.right;
    const inFraction = (item: Glyphs) => item.x >= pivot - 1 && item.right <= Math.min(tag.x - 8, pivot + 125);
    const above = glyphs.filter((item) => inFraction(item) && item.y > tag.y + 2 && item.y < tag.y + 12);
    const below = glyphs.filter((item) => inFraction(item) && item.y < tag.y - 2 && item.y > tag.y - 12);
    const numerator = terms(above);
    const denominator = terms(below);
    if (numerator === null || denominator === null) return [];
    const used = new Set([...lhs, ...above, ...below, tag].map(({ index }) => index));
    const start = Math.min(...used);
    const end = Math.max(...used) + 1;
    // Preserve stream order and any nearby text whose geometry does not identify it as part of the formula.
    if (glyphs.some(({ index }) => index >= start && index < end && !used.has(index))) return [];
    return [{ tag, number, name, pivot, numerator, denominator, start, end }];
  });
  if (candidates.length === 0) return [];

  let display;
  try { display = await page.getOperatorList(); } catch { return []; }
  // These bounds are in the operator's coordinate space. Leave transformed/form content untouched.
  if (display.fnArray.some((op, index) => op === ops.transform || op === ops.paintFormXObjectBegin ||
      (op === ops.setTextRenderingMode && Number(display.argsArray[index]?.[0]) >= 3))) return [];
  const bars: Bounds[] = [];
  const clipStack: boolean[] = [];
  let clipped = false;
  for (let i = 0; i < display.fnArray.length; i += 1) {
    const op = display.fnArray[i];
    if (op === ops.save) clipStack.push(clipped);
    else if (op === ops.restore) clipped = clipStack.pop() ?? true;
    else if (op === ops.clip || op === ops.eoClip) clipped = true;
    if (op !== ops.constructPath || clipped) continue;
    const args = display.argsArray[i];
    if (args?.[0] !== ops.fill && args?.[0] !== ops.eoFill && args?.[0] !== ops.stroke) continue;
    const bounds = args[2] as Bounds | null | undefined;
    const path = args[1]?.[0] as ArrayLike<number> | null | undefined;
    if (bounds == null || path == null || bounds[2] - bounds[0] < 6 || bounds[3] - bounds[1] > 1.2 ||
        !horizontalRule(path, bounds, args[0] === ops.stroke)) continue;
    bars.push(bounds);
  }

  const fractions: PdfFraction[] = [];
  for (const candidate of candidates) {
    const { tag, number, name, pivot, numerator, denominator, start, end } = candidate;
    const left = Math.min(numerator.left, denominator.left);
    const right = Math.max(numerator.right, denominator.right);
    const matchedBars = bars.filter(([x0, y0, x1, y1]) => {
      if (y0 < tag.y - 0.5 || y1 > numerator.y || x0 < pivot - 1 || Math.abs(x0 - left) > 3 ||
          Math.abs(x1 - right) > 3 || x1 >= tag.x - 8) return false;
      const center = (x0 + x1) / 2;
      return [numerator, denominator].every((term) =>
        Math.abs((term.left + term.right) / 2 - center) <= Math.max(2, (x1 - x0) * 0.12));
    });
    if (matchedBars.length !== 1 || fractions.some((prior) => start < prior.end && end > prior.start)) continue;
    fractions.push({
      start, end, number, source: 'pdf-native-geometry',
      bounds: [left, denominator.y, right, numerator.y],
      text: '$$\n' + name + ' = \\frac{' + numerator.text + '}{' + denominator.text + '}\\tag{' + number + '}\n$$',
    });
  }
  return fractions.sort((a, b) => a.start - b.start);
}
