import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { isDoubtful, isNoise, isPart, normalizeText, plainText, readingOrder, titleCandidates } from '../src/title';
import type { TextLine } from '../src/types';

const line = (text: string, y: number, h: number, more: Partial<TextLine> = {}): TextLine => ({
  text, y, h, x: 200, w: text.length * h * 0.5, conf: 0.95, ...more,
});
const anyLine = fc.record({
  text: fc.string({ maxLength: 30, unit: 'grapheme' }),
  conf: fc.double({ min: 0, max: 1, noNaN: true }),
  x: fc.double({ min: 0, max: 2000, noNaN: true }),
  y: fc.double({ min: 0, max: 2000, noNaN: true }),
  w: fc.double({ min: 1, max: 2000, noNaN: true }),
  h: fc.double({ min: 1, max: 400, noNaN: true }),
});

describe('normalizeText', () => {
  it.each([
    ['Amélie', 'amelie'], ['Schindler’s List', 'schindlers list'], ['Fast & Furious', 'fast and furious'],
    ['Straße', 'strasse'], ['  WALL·E  ', 'wall e'], ['Smørrebrød', 'smorrebrod'], ['Romeo + Juliet', 'romeo and juliet'],
    ['İstanbul', 'istanbul'], ['कमला', 'कमला'], ['ハス', 'ハス'], ['バス', 'バス'], ['Ёлки', 'елки'],
  ])('%s', (text, want) => expect(normalizeText(text)).toBe(want));
  it('gives the same text the second time', async () => {
    await fc.assert(fc.property(fc.string({ unit: 'grapheme' }), (s) => normalizeText(normalizeText(s)) === normalizeText(s)));
  });
});

describe('isNoise', () => {
  it.each(['Blu-ray Disc', 'WIDESCREEN', '2-Disc Special Edition', 'DVD', 'DOLBY DIGITAL 5.1', 'Rated PG-13', '12345', 'HOME ENTERTAINMENT', 'WARNER BROS.', 'PG', 'DVD 2',
    'www.example.com', '© 1999 Example', '1:42:10', 'X', '--', 'Season 4 of 12', '2:30', '123 456', 'HTTP://a.b', '120:00 min'])('drops %s', (s) => expect(isNoise(s)).toBe(true));
  it.each(['The Matrix', 'Blade Runner 2049', 'Apollo 13', 'The DVD Murders', 'Heat', 'WARGAMES 1983', 'The Of', 'Up', 'Season 1234a x', 'Disc4you', 'Area 51 Files', 'Fox 2000 story', 'of the 12',
    'SE7EN', 'THX 1138', '12 MONKEYS', 'U-571', 'HOME', 'The Box', 'Everyone', 'One', '1Q84', '11/22/63', '24', '9', '8½', '家', '300', ' 1917 ', '3:10 to Yuma'])(
    'keeps %s', (s) => expect(isNoise(s)).toBe(false));
});

describe('isDoubtful', () => {
  it.each(['D2 34567-9', 'ABC 12345', ' AB 1234 ', 'DU31193', 'THX 1138', '1917', 'U-571', 'HOME', 'The Box', 'The Collector', 'ABC 12'])('%s', (s) => expect(isDoubtful(s)).toBe(true));
  it.each(['12 MONKEYS', '2 FAST 2 FURIOUS', '101 DALMATIANS', '8 MILE', '12 Monkeys', 'Apollo 13', 'HEAT', 'ABCDEFGHI 12', 'APOLLO 13', 'CATCH-22', 'AREA 51', 'The of', 'Home Alone'])(
    'not %s', (s) => expect(isDoubtful(s)).toBe(false));
});

describe('isPart', () => {
  it.each(['VOL. 2', 'Volume 12', 'SEASON TWO', 'Part II', 'Staffel 3', 'vol ٣'])('%s', (s) => {
    expect(isPart(s)).toBe(true);
    expect(isPart(s, true)).toBe(true);
  });
  it.each(['3', '12', 'III', 'X'])('%s is a number only', (s) => {
    expect(isPart(s)).toBe(true);
    expect(isPart(s, true)).toBe(false);
  });
  it.each(['One', '1984', 'Part', 'Heat 2', 'Volume 2 of 3', ''])('not %s', (s) => expect(isPart(s)).toBe(false));
});

describe('titleCandidates', () => {
  it.each([
    ['KILL BILL', 90, 'VOL. 2', 30, 'KILL BILL VOL. 2'],
    ['NARUTO', 90, '12', 60, 'NARUTO 12'],
    ['TOY STORY', 90, '3', 90, 'TOY STORY 3'],
    ['FRIENDS', 90, 'SEASON TWO', 40, 'FRIENDS SEASON TWO'],
  ])('puts the part with %s', (title, h, part, size, want) => {
    const got = titleCandidates([line(title, 100, h), line(part, 100 + (h + size) / 2 + 5, size)]);
    expect(got[0].text).toBe(want);
    expect(got.map((c) => c.text)).toContain(title);
  });
  it('does not put a small or far number with the title', () => {
    for (const number of [line('18', 160, 20), line('18', 900, 80)]) {
      expect(titleCandidates([line('HEAT', 100, 90), number]).map((c) => c.text)).not.toContain('HEAT 18');
    }
  });
  it('never gives a part with no title', () => {
    expect(titleCandidates([line('VOL. 2', 100, 90)])).toEqual([]);
  });
  it.each(['HOME', 'The Box', '1Q84', '11/22/63', '24', '9', '家', 'APOLLO 13', 'CATCH-22'])('finds %s before the small names', (title) => {
    expect(titleCandidates([line(title, 100, 90), line('Toni Morrison', 800, 20)])[0].text).toBe(title);
  });
  it('puts a title in capitals with a number before a smaller name', () => {
    expect(titleCandidates([line('APOLLO 13', 100, 60), line('TOM HANKS', 800, 45)])[0].text).toBe('APOLLO 13');
  });
  it('does not mix 2 words of Hindi that differ in 1 vowel sign', () => {
    expect(titleCandidates([line('कमल', 100, 60), line('कमला', 900, 60)]).map((c) => c.text)).toHaveLength(2);
  });
  it('finds a title with a number before the small names', () => {
    for (const title of ['12 MONKEYS', 'SE7EN', 'THX 1138', '2 FAST 2 FURIOUS', '1917']) {
      expect(titleCandidates([line(title, 100, 90), line('BRUCE WILLIS', 800, 25)])[0].text).toBe(title);
    }
  });
  it('puts a code after a title of the same size', () => {
    expect(titleCandidates([line('D2 34567', 100, 50), line('HEAT', 900, 50)])[0].text).toBe('HEAT');
  });
  it('does not join text that reads in different directions', () => {
    const got = titleCandidates([line('GLADIATOR', 670, 60, { turn: 90 }), line('RUSSELL CROWE', 735, 60, { turn: 0 })]);
    expect(got.map((c) => c.text)).not.toContain('GLADIATOR RUSSELL CROWE');
    expect(readingOrder([line('b', 1, 9, { turn: -90 }), line('a', 99, 9)]).map((l) => l.text)).toEqual(['a', 'b']);
  });
  it('takes the largest text that is not a package word', () => {
    const got = titleCandidates([line('BLU-RAY DISC', 20, 90), line('THE MATRIX', 400, 60), line('Keanu Reeves', 900, 20)]);
    expect(got[0].text).toBe('THE MATRIX');
    expect(got.map((c) => c.text)).not.toContain('BLU-RAY DISC');
  });
  it('joins the rows of 1 title, from the top', () => {
    const got = titleCandidates([line('OF THE RINGS', 170, 60), line('THE LORD', 100, 60), line('a film', 800, 15)]);
    expect(got[0].text).toBe('THE LORD OF THE RINGS');
  });
  it('joins the words of 1 row, from the left', () => {
    const got = titleCandidates([line('RUNNER', 100, 50, { x: 330 }), line('BLADE', 102, 50, { x: 180 })]);
    expect(got[0].text).toBe('BLADE RUNNER');
  });
  it('gives each line of a block also alone', () => {
    const texts = titleCandidates([line('DUNE', 100, 60), line('Herbert', 165, 45)]).map((c) => c.text);
    expect(texts).toContain('DUNE');
    expect(texts).toContain('DUNE Herbert');
  });
  it('does not use text that is not sure', () => {
    expect(titleCandidates([line('GARBAGE', 100, 90, { conf: 0.49 })])).toEqual([]);
    expect(titleCandidates([line('GOOD', 100, 90, { conf: 0.5 })])).toHaveLength(1);
  });
  it('puts a sure line before a line that is not sure', () => {
    const got = titleCandidates([line('Alpha', 100, 60, { conf: 0.6 }), line('Gamma', 900, 60, { conf: 0.99 })]);
    expect(got[0].text).toBe('Gamma');
  });
  it('puts a very long block lower', () => {
    const long = titleCandidates([line('a tale told by one man who saw it all happen twice', 100, 50), line('Dune The Second Part', 900, 50)]);
    expect(long[0].text).toBe('Dune The Second Part');
  });
  it('joins rows only when they are near, over each other and about the same size', () => {
    const joins = (more: Partial<TextLine>): boolean => {
      const base = { text: 'ALPHA', conf: 1, x: 100, y: 100, w: 100, h: 40 };
      const other = { text: 'BRAVO', conf: 1, x: 100, y: 150, w: 100, h: 40, ...more };
      return titleCandidates([base, other]).some((c) => /ALPHA.*BRAVO|BRAVO.*ALPHA/.test(c.text));
    };
    // The next row: the gap is less than 0.75 of the height.
    expect(joins({ y: 169 })).toBe(true);
    expect(joins({ y: 170 })).toBe(false);
    expect(joins({ y: 31 })).toBe(true);
    expect(joins({ y: 30 })).toBe(false);
    // The rows overlap by more than 0.3 of the width.
    expect(joins({ x: 169 })).toBe(true);
    expect(joins({ x: 170 })).toBe(false);
    expect(joins({ x: 31 })).toBe(true);
    expect(joins({ x: 30 })).toBe(false);
    // The same row: the gap is less than 1.1 of the height.
    expect(joins({ y: 100, x: 243 })).toBe(true);
    expect(joins({ y: 100, x: 245 })).toBe(false);
    expect(joins({ y: 119, x: 243 })).toBe(true);
    expect(joins({ y: 121, x: 243 })).toBe(false);
    // The smaller text has at least 0.3 of the height.
    expect(joins({ h: 12, y: 130 })).toBe(true);
    expect(joins({ h: 11, y: 130 })).toBe(false);
  });
  it('gives an exact score', () => {
    const one = (text: string, more: Partial<TextLine> = {}): TextLine => ({ text, conf: 1, x: 100, y: 100, w: 100, h: 40, ...more });
    const score = (lines: TextLine[], text: string): number | undefined => titleCandidates(lines, 9).find((c) => c.text === text)?.score;
    const big = one('LARGEST', { y: 900, h: 80, w: 200 });
    expect(score([one('ALPHA')], 'ALPHA')).toBeCloseTo(1.05);
    expect(score([one('ALPHA', { conf: 0.8 })], 'ALPHA')).toBeCloseTo(1.05 * 0.64);
    expect(score([one('ALPHA'), big], 'ALPHA')).toBeCloseTo(1.05 * 0.5 * 0.5);
    // A short text, with fewer than 4 letters, and a text of more than 9 words.
    expect(score([one('Pi x')], 'Pi x')).toBeCloseTo(1.05 * 0.6);
    expect(score([one('AB 1234')], 'AB 1234')).toBeCloseTo(1.05 * 0.5);
    expect(score([one('Heat')], 'Heat')).toBeCloseTo(1.05);
    expect(score([one('a b c d e f g h i')], 'a b c d e f g h i')).toBeCloseTo(1.05);
    expect(score([one('a b c d e f g h i j')], 'a b c d e f g h i j')).toBeCloseTo(1.05 * 0.5);
    // A block: the mean height counts the area of each line. 1 line of a block gets 0.9.
    const block = [one('ALPHA'), one('BRAVO', { y: 135, h: 20, conf: 0.5 })];
    expect(score(block, 'ALPHA BRAVO')).toBeCloseTo(0.95 * ((40 * 4000 + 20 * 2000) / 6000 / 40) * (5000 / 6000) ** 2);
    expect(score([one('ALPHA'), one('BRAVO', { y: 145 })], 'BRAVO')).toBeCloseTo(0.9);
  });
  it('does not join more than 6 lines, and gives 6 candidates if there is no limit', () => {
    const rows = (n: number): TextLine[] => Array.from({ length: n }, (_, i) => line(`Word${'abcdefgh'[i]}`, 100 + i * 50, 40));
    const longest = (n: number): number => Math.max(...titleCandidates(rows(n), 99).map((c) => c.text.split(' ').length));
    expect(longest(6)).toBe(6);
    expect(longest(7)).toBe(1);
    expect(titleCandidates(rows(8))).toHaveLength(6);
  });
  it('keeps the rules for all input', async () => {
    await fc.assert(fc.property(fc.array(anyLine, { maxLength: 15 }), fc.integer({ min: 0, max: 8 }), (lines, max) => {
      const got = titleCandidates(lines, max);
      expect(got.length).toBeLessThanOrEqual(max);
      const keys = got.map((c) => normalizeText(c.text));
      expect(new Set(keys).size).toBe(keys.length);
      got.forEach((c, i) => {
        expect(c.score).toBeGreaterThanOrEqual(0);
        if (i) expect(c.score).toBeLessThanOrEqual(got[i - 1].score);
        // Each word comes from the picture. The rules never add a word.
        for (const word of c.text.split(' ')) expect(lines.some((l) => l.text.includes(word))).toBe(true);
      });
    }));
  });
  it('does not depend on the order of the lines or on the size of the picture', async () => {
    const lines = [line('THE', 100, 50), line('GODFATHER', 155, 55), line('PART II', 500, 30), line('DVD', 900, 80)];
    const want = titleCandidates(lines).map((c) => c.text);
    await fc.assert(fc.property(fc.shuffledSubarray(lines, { minLength: 4 }), fc.double({ min: 0.2, max: 5, noNaN: true }), (some, k) => {
      const scaled = some.map((l) => ({ ...l, x: l.x * k, y: l.y * k, w: l.w * k, h: l.h * k }));
      expect(titleCandidates(scaled).map((c) => c.text)).toEqual(want);
    }));
  });
});

describe('readingOrder and plainText', () => {
  it('keeps every line', async () => {
    await fc.assert(fc.property(fc.array(anyLine, { maxLength: 20 }), (lines) => {
      const got = readingOrder(lines);
      expect(got).toHaveLength(lines.length);
      expect(new Set(got)).toEqual(new Set(lines));
    }));
  });
  it('gives the sure text from the top, and not more than the limit', () => {
    const lines = [line('two', 200, 20), line('one', 100, 20), line('no', 300, 20, { conf: 0.1 })];
    expect(plainText(lines)).toBe('one\ntwo');
    expect(plainText(lines, 5)).toBe('one\nt');
    expect(plainText([line('half', 1, 20, { conf: 0.5 })])).toBe('half');
  });
  it('puts lines in 1 row if they are less than half a line apart', () => {
    const order = (y: number): string => readingOrder([line('B', 100, 40, { x: 300 }), line('A', y, 40, { x: 100 })]).map((l) => l.text).join('');
    expect(order(119)).toBe('AB');
    expect(order(120)).toBe('BA');
    expect(order(81)).toBe('AB');
  });
});
