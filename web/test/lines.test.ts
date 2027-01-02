import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { Reading } from '../src/decode';
import { direction, largestFirst, toTry } from '../src/lines';
import type { Box } from '../src/types';

const size = fc.integer({ min: 1, max: 2000 });
const boxes = fc.array(fc.record<Box>({ cx: size, cy: size, w: size, h: size, t: fc.constant(0) }), { maxLength: 15 });
const readings = fc.array(fc.record<Reading>({ text: fc.string({ maxLength: 9 }), conf: fc.integer({ min: 1, max: 10 }) }), { maxLength: 4 });
const area = (b: Box): number => b.w * b.h;

describe('largestFirst', () => {
  it('keeps each line 1 time, the largest first', async () => {
    await fc.assert(fc.property(boxes, (all) => {
      const before = [...all];
      const got = largestFirst(all);
      expect(all).toEqual(before);
      expect(got).toHaveLength(all.length);
      expect(new Set(got)).toEqual(new Set(all));
      for (let i = 1; i < got.length; i++) expect(area(got[i - 1])).toBeGreaterThanOrEqual(area(got[i]));
    }));
  });
});

describe('toTry', () => {
  it('takes the first 3 lines that stand', async () => {
    await fc.assert(fc.property(boxes, (all) => {
      const got = toTry(all);
      const standing = all.filter((b) => b.h > 1.5 * b.w);
      expect(got).toEqual(standing.slice(0, 3));
    }));
  });
});

describe('direction', () => {
  const read = (text: string, conf = 1): Reading => ({ text, conf });
  it('follows the text that is long and sure', () => {
    expect(direction([read('HEAT')], [read('LV')])).toBe(90);
    expect(direction([read('LV')], [read('HEAT')])).toBe(-90);
    expect(direction([read('HEATHEAT', 0.1)], [read('HEAT', 0.9)])).toBe(-90);
    // The sum counts, and not 1 good line.
    expect(direction([read('HEAT'), read('X')], [read('ABC'), read('ABC')])).toBe(-90);
  });
  it('is down with no text or with the same text', async () => {
    await fc.assert(fc.property(readings, (same) => void expect(direction(same, same)).toBe(90)));
    expect(direction([], [])).toBe(90);
  });
  it('is the other one if the 2 readings change places', async () => {
    await fc.assert(fc.property(readings, readings, (a, b) => {
      const sum = (all: Reading[]): number => all.reduce((n, r) => n + r.conf * r.text.length, 0);
      fc.pre(sum(a) !== sum(b));
      expect(direction(a, b)).toBe(-direction(b, a));
    }));
  });
});
