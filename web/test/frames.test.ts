import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { AGREE_MS, AWAY_MS, FrameGate, editDistance, sameItem, sameText, sameTexts } from '../src/frames';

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
    ['Season 1 Friends', 'Season 2 Friends'], ['Friends Season One', 'Friends Season Two'],
    ['The Complete Fifth Season', 'The Complete Sixth Season'], ['ゴジラの逆襲 二', 'ゴジラの逆襲 三'], ['توي ستوري ٢', 'توي ستوري ٣'], ['Apollo 13', 'Apollo 11']])('%s is not %s', (a, b) => {
    expect(sameText(a, b)).toBe(false);
    expect(sameText(b, a)).toBe(false);
  });
  it.each([['GLADIATOR', 'GLADIAT0R'], ['ROCKY II', 'ROCKY Il'], ['ROCKY II', 'ROCKY 1I'], ['ROCKY II', 'ROCKY |I'],
    ['The King and I', 'The King and l']])('%s is %s', (a, b) => {
    expect(sameText(a, b)).toBe(true);
    expect(sameText(b, a)).toBe(true);
  });
  it.each([
    'one two three four five six seven eight nine ten eleven twelve',
    'first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth',
    '一 二 三 四 五 六 七 八 九 十',
  ])('each number word is another item: %s', (list) => {
    const long = 'The Complete Collected Stories of Friends';
    const words = list.split(' ');
    for (const a of words) {
      for (const b of words) expect(sameText(`${long} ${a}`, `${long} ${b}`), `${a} ${b}`).toBe(a === b);
      expect(sameText(`${long} ${a}`, long)).toBe(false);
    }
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
  it('never gives the same item 2 times in a row', () => {
    const gate = new FrameGate();
    gate.accept('Heat', 0);
    for (const day of [1, 2, 3]) expect(gate.push('Heat', day * 24 * 60 * 60 * 1000)).toBeNull();
    gate.accept('HEAT', 1);
    gate.accept('Alien', 2);
    expect([gate.push('Heat', AWAY_MS + 1), gate.push('Heat', AWAY_MS + 2)]).toEqual([null, 'Heat']);
  });
  it('knows an item when its title and its author change places', () => {
    const gate = new FrameGate();
    expect(gate.push(['MICHAEL MANN', 'HEAT'], 0)).toBeNull();
    expect(gate.push(['HEAT', 'MICHAEL MANN'], 100)).toBe('HEAT');
    for (let i = 2; i < 9; i++) expect(gate.push(i % 2 ? ['HEAT', 'MICHAEL MANN'] : ['MICHAEL MANN', 'HEAT'], i * 100)).toBeNull();
    // Another item by the same person is another item.
    expect(gate.push(['MICHAEL MANN', 'THIEF'], 1000)).toBeNull();
    expect(gate.push(['THIEF', 'MICHAEL MANN'], 1100)).toBe('THIEF');
    expect([sameItem([], []), sameItem(['A B'], []), sameItem(['one', 'two', 'three'], ['three', 'one'])]).toEqual([false, false, true]);
  });
  it('knows an item when 1 of its texts is missing', () => {
    const gate = new FrameGate();
    gate.accept(['HEAT', 'MICHAEL MANN'], 0);
    for (let i = 1; i < 5; i++) expect(gate.push(['MICHAEL MANN'], i)).toBeNull();
    gate.accept(['DUNE'], 10);
    for (let i = 11; i < 15; i++) expect(gate.push(['FRANK HERBERT', 'DUNE'], i)).toBeNull();
    expect([sameTexts(['A B', 'C D'], ['C D', 'A B']), sameTexts(['A B'], ['A B', 'C D']), sameTexts(['A B', 'C D'], ['A B'])]).toEqual([true, false, false]);
  });
  it('can forget an item', () => {
    const gate = new FrameGate();
    gate.accept('Heat', 0);
    gate.forget('HEAT');
    expect([gate.push('Heat', 1), gate.push('Heat', 2)]).toEqual([null, 'Heat']);
  });
  it('gives the same item again after another item and some time', () => {
    const gate = new FrameGate();
    gate.accept('Heat', 0);
    gate.accept('Alien', 0);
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
  it('counts an item 1 time with a wrong letter or blurred frames', () => {
    const gate = new FrameGate();
    const got = ['GLADIATOR', 'GLADIATOR', 'GLADIAT0R', 'GLADIAT0R'].map((t, i) => gate.push(t, i * 300));
    for (let t = 5400; t < 60000; t += 4500) got.push(gate.push('GLADIATOR', t));
    expect(got.filter(Boolean)).toEqual(['GLADIATOR']);
  });
  it('finds both texts if they change in each frame', () => {
    const gate = new FrameGate();
    const got = Array.from({ length: 40 }, (_, i) => gate.push(i % 2 ? 'Heat' : 'Al Pacino', i * 300));
    expect(got.filter(Boolean)).toEqual(['Al Pacino', 'Heat']);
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
      let count = 0;
      for (const [text, wait] of steps) {
        now += wait;
        if (gate.push(text, now)) count++;
      }
      expect(count).toBeLessThanOrEqual(1);
    }));
  });
});
