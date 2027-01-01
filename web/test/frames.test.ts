import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { AGREE_MS, AWAY_MS, FrameGate, editDistance, sameText } from '../src/frames';

describe('editDistance', () => {
  it.each([['', '', 0], ['abc', '', 3], ['', 'ab', 2], ['kitten', 'sitting', 3], ['heat', 'heat', 0]])(
    '%s and %s', (a, b, n) => expect(editDistance(a as string, b as string)).toBe(n));
  it('is the same in both directions and not more than the longest text', async () => {
    await fc.assert(fc.property(fc.string({ maxLength: 12 }), fc.string({ maxLength: 12 }), (a, b) => {
      const d = editDistance(a, b);
      expect(d).toBe(editDistance(b, a));
      expect(d).toBeLessThanOrEqual(Math.max(a.length, b.length));
      expect(d === 0).toBe(a === b);
    }));
  });
});

describe('sameText', () => {
  it('permits 1 wrong letter in 5', () => {
    expect(sameText('HEATS', 'heatx')).toBe(true);
    expect(sameText('Heat', 'Meat')).toBe(false);
    expect(sameText('The Matrix', 'TheMatrlx')).toBe(true);
    expect(sameText('!!', '??')).toBe(false);
  });
  it.each([['Toy Story', 'Toy Story 2'], ['Toy Story 2', 'Toy Story 3'], ['Rocky II', 'Rocky III'], ['Rocky', 'Rocky V'],
    ['Season 1 Friends', 'Season 2 Friends'], ['Apollo 13', 'Apollo 11']])('%s is not %s', (a, b) => {
    expect(sameText(a, b)).toBe(false);
    expect(sameText(b, a)).toBe(false);
  });
  it('a first word of Roman letters is a word', () => {
    expect(sameText('XXX The Movie', 'XXY The Movie')).toBe(true);
  });
});

describe('FrameGate', () => {
  it('gives a text when 2 readings agree, and 1 time only', () => {
    const gate = new FrameGate();
    expect(gate.push('The Matrix', 0)).toBeNull();
    expect(gate.push('The Matrlx', 500)).toBe('The Matrlx');
    for (let t = 1000; t < 20000; t += 500) expect(gate.push('The Matrix', t)).toBeNull();
  });
  it('does not count 2 readings that differ or that are far apart', () => {
    const gate = new FrameGate();
    gate.push('Heat', 0);
    expect(gate.push('Alien', 500)).toBeNull();
    expect(gate.push('Alien', 500 + AGREE_MS)).toBeNull();
    expect(gate.push('Alien', 499 + 2 * AGREE_MS)).toBe('Alien');
  });
  it('gives the same item again after it was away', () => {
    const gate = new FrameGate();
    gate.accept('Heat', 0);
    expect(gate.push('Heat', AWAY_MS - 1)).toBeNull();
    expect(gate.push('Heat', 2 * AWAY_MS - 1)).toBeNull();
    expect(gate.push('Heat', 2 * AWAY_MS)).toBe('Heat');
  });
  it('goes on to the next item', () => {
    const gate = new FrameGate();
    gate.accept('Heat', 0);
    expect(gate.push('Alien', 100)).toBeNull();
    expect(gate.push('Heat', 150)).toBeNull();
    expect(gate.push('Alien', 200)).toBe('Alien');
  });
  it('takes the sequel that is next on the shelf', () => {
    const gate = new FrameGate();
    gate.accept('Toy Story 2', 0);
    expect(gate.push('Toy Story 3', 100)).toBeNull();
    expect(gate.push('Toy Story 3', 200)).toBe('Toy Story 3');
  });
  it('gives each text of 1 cover 1 time, also if they change', () => {
    const gate = new FrameGate();
    const texts = Array.from({ length: 40 }, (_, i) => (i % 4 < 2 ? 'Heat' : 'Al Pacino'));
    expect(texts.map((t, i) => gate.push(t, i * 300)).filter(Boolean)).toEqual(['Heat', 'Al Pacino']);
  });
  it('gives nothing for an empty reading', () => {
    const gate = new FrameGate();
    expect([gate.push(null, 0), gate.push('', 1), gate.push('--', 2), gate.push('--', 3)]).toEqual([null, null, null, null]);
  });
  it('an empty frame between 2 readings does no harm', () => {
    const gate = new FrameGate();
    gate.push('Heat', 0);
    gate.push(null, 100);
    expect(gate.push('Heat', 200)).toBe('Heat');
  });
  it('gives an item 1 time at most while it stays in the picture', async () => {
    const step = fc.tuple(fc.constantFrom('Heat', null), fc.integer({ min: 1, max: AWAY_MS }));
    await fc.assert(fc.property(fc.array(step), (steps) => {
      const gate = new FrameGate();
      let now = 0;
      let seen = 0;
      let longest = 0;
      let count = 0;
      for (const [text, wait] of steps) {
        now += wait;
        if (gate.push(text, now)) count++;
        if (!text) continue;
        longest = Math.max(longest, seen ? now - seen : 0);
        seen = now;
      }
      if (longest < AWAY_MS) expect(count).toBeLessThanOrEqual(1);
    }));
  });
});
