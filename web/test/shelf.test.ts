import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { itemAt, shelfItems } from '../src/shelf';
import type { Box } from '../src/types';

const tall = (cx: number, w = 40, cy = 500): Box => ({ cx, cy, w, h: 600, t: 0 });
const flat = (cy: number, h = 40, cx = 500): Box => ({ cx, cy, w: 600, h, t: 0 });

describe('shelfItems', () => {
  it('gives 1 strip for each spine, from left to right', () => {
    const items = shelfItems([tall(500), tall(100), tall(300)], 1000, 1000);
    expect(items.map((i) => i.cut)).toEqual([
      { x: 40, y: 0, w: 120, h: 1000 }, { x: 240, y: 0, w: 120, h: 1000 }, { x: 440, y: 0, w: 120, h: 1000 },
    ]);
    expect(items.map((i) => i.boxes[0].cx)).toEqual([100, 300, 500]);
  });
  it('ends a strip in the middle between 2 spines', () => {
    const [a, b] = shelfItems([tall(100), tall(160)], 1000, 1000);
    expect([a.cut.x + a.cut.w, b.cut.x]).toEqual([130, 130]);
  });
  it('puts 2 lines that overlap on 1 spine, in the order in which they came', () => {
    const lines = [tall(118, 30, 800), tall(100, 40, 200)];
    const [item, ...more] = shelfItems(lines, 1000, 1000);
    expect([item.boxes, more]).toEqual([lines, []]);
    // Lines that only touch are on 2 spines.
    expect(shelfItems([tall(100), tall(132)], 1000, 1000)).toHaveLength(2);
    expect(shelfItems([tall(100), tall(131)], 1000, 1000)).toHaveLength(1);
  });
  it('keeps the wide line when a thin one is inside it', () => {
    const [item] = shelfItems([tall(100, 80), tall(90, 20), tall(125, 20)], 1000, 1000);
    expect(item.boxes).toHaveLength(3);
    expect(item.cut).toEqual({ x: 0, y: 0, w: 220, h: 1000 });
  });
  it('finds items that lie on each other', () => {
    const items = shelfItems([flat(700), flat(300), tall(20, 10)], 1000, 1000);
    expect(items.map((i) => i.cut)).toEqual([{ x: 0, y: 240, w: 1000, h: 120 }, { x: 0, y: 640, w: 1000, h: 120 }]);
    expect(shelfItems([], 1000, 1000)).toEqual([]);
  });
  it('gives strips in the picture that do not overlap, with each line 1 time', async () => {
    const box = fc.record({ cx: fc.integer({ min: 0, max: 1000 }), cy: fc.constant(500), w: fc.integer({ min: 4, max: 90 }), h: fc.constant(600), t: fc.constant(0) });
    await fc.assert(fc.property(fc.array(box, { maxLength: 12 }), (boxes) => {
      const items = shelfItems(boxes, 1000, 1000);
      expect(items.reduce((n, i) => n + i.boxes.length, 0)).toBe(boxes.length);
      let end = 0;
      for (const { cut } of items) {
        expect(cut.x).toBeGreaterThanOrEqual(end - 1e-6);
        end = cut.x + cut.w;
        expect(end).toBeLessThanOrEqual(1000 + 1e-6);
      }
    }));
  });
});

describe('itemAt', () => {
  const items = shelfItems([tall(100), tall(300)], 1000, 1000);
  it.each([[100, 0], [300, 1], [0, 0], [190, 0], [210, 1], [999, 1]])('at %i it is %i', (x, want) => {
    expect(itemAt(items, x, 500)).toBe(want);
  });
  it('looks at the height for items that lie', () => {
    const lying = shelfItems([flat(300), flat(700)], 1000, 1000);
    expect([itemAt(lying, 5, 320), itemAt(lying, 5, 600), itemAt([], 1, 1)]).toEqual([0, 1, -1]);
  });
});
