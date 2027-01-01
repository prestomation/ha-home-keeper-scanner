// The geometry of text detection: from the score map of the model to rotated boxes.
//
// All functions are pure. They replace OpenCV, which is too large to send to a phone.

import type { Box, TextLine } from './types';

export type Point = [number, number];

export interface Region {
  points: Point[];
  /** The mean score of the pixels. */
  score: number;
}

/** A smaller region than this many pixels is noise. */
const MIN_PIXELS = 12;

/** The 8-connected regions of `map` with a score above `threshold`. */
export function regions(map: ArrayLike<number>, width: number, height: number, threshold: number): Region[] {
  const seen = new Uint8Array(width * height);
  const stack = new Int32Array(width * height);
  const out: Region[] = [];
  for (let start = 0; start < width * height; start++) {
    if (seen[start] || map[start] <= threshold) continue;
    let top = 0;
    let sum = 0;
    let count = 0;
    const left = new Map<number, number>();
    const right = new Map<number, number>();
    stack[top++] = start;
    seen[start] = 1;
    while (top) {
      const at = stack[--top];
      const x = at % width;
      const y = (at - x) / width;
      sum += map[at];
      count++;
      left.set(y, Math.min(left.get(y) ?? x, x));
      right.set(y, Math.max(right.get(y) ?? x, x));
      for (let ny = Math.max(0, y - 1); ny <= Math.min(height - 1, y + 1); ny++) {
        for (let nx = Math.max(0, x - 1); nx <= Math.min(width - 1, x + 1); nx++) {
          const next = ny * width + nx;
          if (seen[next] || map[next] <= threshold) continue;
          seen[next] = 1;
          stack[top++] = next;
        }
      }
    }
    if (count < MIN_PIXELS) continue;
    const points: Point[] = [];
    for (const [y, x0] of left) {
      const x1 = (right.get(y) as number) + 1;
      points.push([x0, y], [x0, y + 1], [x1, y], [x1, y + 1]);
    }
    out.push({ points, score: sum / count });
  }
  return out;
}

function halfHull(points: Point[]): Point[] {
  const out: Point[] = [];
  for (const p of points) {
    while (out.length > 1) {
      const a = out[out.length - 2];
      const b = out[out.length - 1];
      if ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) > 0) break;
      out.pop();
    }
    out.push(p);
  }
  out.pop();
  return out;
}

/** The convex hull of the points. */
export function convexHull(points: Point[]): Point[] {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  return [...halfHull(sorted), ...halfHull([...sorted].reverse())];
}

/** The smallest rotated box around a convex hull, with an angle from -45 to 45 degrees. */
export function smallestBox(hull: Point[]): Box | null {
  let best: Box | null = null;
  let bestArea = Infinity;
  hull.forEach((a, i) => {
    const b = hull[(i + 1) % hull.length];
    const angle = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const us = hull.map(([x, y]) => x * cos + y * sin);
    const vs = hull.map(([x, y]) => y * cos - x * sin);
    const u0 = Math.min(...us);
    const u1 = Math.max(...us);
    const v0 = Math.min(...vs);
    const v1 = Math.max(...vs);
    const area = (u1 - u0) * (v1 - v0);
    if (area >= bestArea - 1e-6) return;
    bestArea = area;
    const u = (u0 + u1) / 2;
    const v = (v0 + v1) / 2;
    best = uprightBox({ cx: u * cos - v * sin, cy: u * sin + v * cos, w: u1 - u0, h: v1 - v0, t: angle });
  });
  return best;
}

/** The same box with an angle from -45 to 45 degrees. */
export function uprightBox(box: Box): Box {
  const turns = Math.ceil(box.t / (Math.PI / 2) - 0.5);
  const t = box.t - turns * (Math.PI / 2);
  return turns % 2 === 0 ? { ...box, t } : { ...box, w: box.h, h: box.w, t };
}

/** Make a box larger: the model finds the core of the text, not its edge. */
export function growBox(box: Box, ratio: number): Box {
  const edge = (box.w * box.h * ratio) / (box.w + box.h);
  return { ...box, w: box.w + edge, h: box.h + edge };
}

/** True if the text of the box runs up or down. */
export function isTall(box: Box): boolean {
  return box.h > 1.5 * box.w;
}

/**
 * The box in the frame in which its text reads from left to right. `turn` is 0 for
 * level text, 90 for text that reads down and -90 for text that reads up.
 */
export function readingFrame(
  box: Box,
  turn: number,
  imageWidth: number,
  imageHeight: number,
): Omit<TextLine, 'text' | 'conf'> {
  if (turn === 90) return { x: box.cy, y: imageWidth - box.cx, w: box.h, h: box.w, turn };
  if (turn === -90) return { x: imageHeight - box.cy, y: box.cx, w: box.h, h: box.w, turn };
  return { x: box.cx, y: box.cy, w: box.w, h: box.h, turn: 0 };
}
