// Which lines of text are on the same item of a full shelf? Pure rules.
//
// Spines stand side by side, or lie on each other. The text of 1 spine is in 1 strip of
// the picture, so the strips come from the text and not from the edges of the spines.

import { isTall } from './geometry';
import type { Box, Cut } from './types';

/**
 * 2 lines are on 1 spine if they overlap by this part of the text height. Large text
 * nearly touches the text of the next spine, so a small gap is not enough.
 */
const OVERLAP = 0.2;
/** The strip is wider than its text by this part of the text height, on each side. */
const EDGE = 1;

export interface ShelfItem {
  cut: Cut;
  /** The lines on it, in the order in which they came. */
  boxes: Box[];
}

interface Strip {
  from: number;
  to: number;
  size: number;
  boxes: Box[];
}

const area = (boxes: Box[]): number => boxes.reduce((sum, b) => sum + b.w * b.h, 0);

/** The items in a picture of this size, from left to right or from top to bottom. */
export function shelfItems(boxes: Box[], width: number, height: number): ShelfItem[] {
  const tall = boxes.filter(isTall);
  const flat = boxes.filter((b) => !isTall(b));
  const upright = area(tall) >= area(flat);
  const lines = (upright ? tall : flat).map((box): Strip => {
    const [at, size] = upright ? [box.cx, box.w] : [box.cy, box.h];
    return { from: at - size / 2, to: at + size / 2, size, boxes: [box] };
  });
  const strips: Strip[] = [];
  for (const line of lines.sort((a, b) => a.from - b.from)) {
    const last = strips[strips.length - 1];
    if (last && last.to - line.from > OVERLAP * Math.max(last.size, line.size)) {
      last.to = Math.max(last.to, line.to);
      last.size = Math.max(last.size, line.size);
      last.boxes.push(...line.boxes);
    } else strips.push(line);
  }
  const end = upright ? width : height;
  return strips.map((strip, i) => {
    const before = i ? (strips[i - 1].to + strip.from) / 2 : 0;
    const after = i < strips.length - 1 ? (strip.to + strips[i + 1].from) / 2 : end;
    const from = Math.max(before, strip.from - EDGE * strip.size, 0);
    const size = Math.min(after, strip.to + EDGE * strip.size, end) - from;
    return {
      cut: upright ? { x: from, y: 0, w: size, h: height } : { x: 0, y: from, w: width, h: size },
      boxes: boxes.filter((b) => strip.boxes.includes(b)),
    };
  });
}

/** The index of the item at a point, or of the nearest one. It is -1 if there is none. */
export function itemAt(items: ShelfItem[], x: number, y: number): number {
  let best = -1;
  let least = Infinity;
  items.forEach(({ cut }, i) => {
    const away = Math.max(cut.x - x, x - cut.x - cut.w, cut.y - y, y - cut.y - cut.h, 0);
    if (away < least) [best, least] = [i, away];
  });
  return best;
}
