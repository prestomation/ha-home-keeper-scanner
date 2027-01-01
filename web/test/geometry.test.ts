import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { convexHull, growBox, isTall, readingFrame, regions, smallestBox, uprightBox, type Point } from '../src/geometry';

const QUARTER = Math.PI / 4;
const corners = (cx: number, cy: number, w: number, h: number, t: number): Point[] =>
  [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]): Point => {
    const u = (a * w) / 2;
    const v = (b * h) / 2;
    return [cx + u * Math.cos(t) - v * Math.sin(t), cy + u * Math.sin(t) + v * Math.cos(t)];
  });

describe('regions', () => {
  const paint = (w: number, h: number, rects: number[][]): Float32Array => {
    const map = new Float32Array(w * h);
    for (const [x, y, rw, rh, v] of rects) for (let j = y; j < y + rh; j++) for (let i = x; i < x + rw; i++) map[j * w + i] = v;
    return map;
  };
  it('finds each region with its mean score', () => {
    const got = regions(paint(40, 20, [[2, 2, 10, 4, 0.9], [20, 10, 6, 6, 0.5]]), 40, 20, 0.2);
    expect(got.map((r) => r.score.toFixed(2))).toEqual(['0.90', '0.50']);
    const box = smallestBox(convexHull(got[0].points));
    expect(box).toMatchObject({ cx: 7, cy: 4, w: 10, h: 4 });
  });
  it('does not use a region of fewer than 12 pixels, or a score at the threshold', () => {
    expect(regions(paint(20, 20, [[1, 1, 11, 1, 1]]), 20, 20, 0.2)).toHaveLength(0);
    expect(regions(paint(20, 20, [[1, 1, 12, 1, 1]]), 20, 20, 0.2)).toHaveLength(1);
    expect(regions(paint(20, 20, [[1, 1, 9, 9, 0.5]]), 20, 20, 0.5)).toHaveLength(0);
  });
  it('joins regions that touch at a corner, and not over the edge of the picture', () => {
    expect(regions(paint(20, 20, [[0, 0, 4, 4, 1], [4, 4, 4, 4, 1]]), 20, 20, 0.2)).toHaveLength(1);
    expect(regions(paint(20, 20, [[16, 0, 4, 4, 1], [0, 1, 4, 4, 1]]), 20, 20, 0.2)).toHaveLength(2);
  });
});

describe('boxes', () => {
  const size = fc.double({ min: 5, max: 500, noNaN: true });
  const at = fc.double({ min: -500, max: 500, noNaN: true });
  const angle = fc.double({ min: -Math.PI, max: Math.PI, noNaN: true });
  it('finds a rotated box again', async () => {
    await fc.assert(fc.property(at, at, size, size, angle, (cx, cy, w, h, t) => {
      const box = smallestBox(convexHull(corners(cx, cy, w, h, t)));
      expect(box?.cx).toBeCloseTo(cx, 3);
      expect(box?.cy).toBeCloseTo(cy, 3);
      expect((box?.w ?? 0) * (box?.h ?? 0)).toBeCloseTo(w * h, 1);
      expect(Math.abs(box?.t ?? 9)).toBeLessThanOrEqual(QUARTER + 1e-9);
    }));
  });
  it('keeps the same corners when it turns a box', () => {
    const key = (p: Point[]): string[] => p.map(([x, y]) => `${Math.round(x)},${Math.round(y)}`).sort();
    for (const t of [0, 0.3, 1, 1.9, 3, -0.5, -1.2, -2.8]) {
      const up = uprightBox({ cx: 10, cy: 20, w: 101, h: 31, t });
      expect(key(corners(up.cx, up.cy, up.w, up.h, up.t))).toEqual(key(corners(10, 20, 101, 31, t)));
    }
  });
  it('grows a box by the same distance on each side', () => {
    expect(growBox({ cx: 0, cy: 0, w: 30, h: 10, t: 0 }, 1)).toMatchObject({ w: 37.5, h: 17.5 });
  });
  it('knows a tall box', () => {
    expect(isTall({ cx: 0, cy: 0, w: 10, h: 15, t: 0 })).toBe(false);
    expect(isTall({ cx: 0, cy: 0, w: 10, h: 16, t: 0 })).toBe(true);
  });
  it('has no box for no points', () => expect(smallestBox(convexHull([]))).toBeNull());
});

describe('readingFrame', () => {
  // A spine of 100 x 800: the first word is at the top if the text reads down.
  const top = { cx: 40, cy: 100, w: 30, h: 150, t: 0 };
  const low = { cx: 40, cy: 600, w: 30, h: 150, t: 0 };
  it('puts the words of a spine that reads down in order', () => {
    expect(readingFrame(top, 90, 100, 800)).toEqual({ x: 100, y: 60, w: 150, h: 30, turn: 90 });
    expect(readingFrame(top, 90, 100, 800).x).toBeLessThan(readingFrame(low, 90, 100, 800).x);
  });
  it('puts the words of a spine that reads up in order', () => {
    expect(readingFrame(top, -90, 100, 800)).toEqual({ x: 700, y: 40, w: 150, h: 30, turn: -90 });
    expect(readingFrame(low, -90, 100, 800).x).toBeLessThan(readingFrame(top, -90, 100, 800).x);
  });
  it('does not change level text', () => {
    expect(readingFrame(top, 0, 100, 800)).toEqual({ x: 40, y: 100, w: 30, h: 150, turn: 0 });
  });
});
