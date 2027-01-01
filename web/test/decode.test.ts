import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { decodeSteps, isMixedScript, latinMask } from '../src/decode';

const CHARS = ['', 'a', 'b', 'c', ' ', '亿'];
const steps = (ids: number[], p = 0.9): number[] => ids.flatMap((id) => CHARS.map((_, i) => (i === id ? p : 0.01)));

describe('decodeSteps', () => {
  it('joins the same character, and a gap keeps 2', () => {
    expect(decodeSteps(steps([1, 1, 0, 1, 2, 2]), 6, CHARS).text).toBe('aab');
  });
  it('gives the mean score of the characters, without the gaps', () => {
    const got = decodeSteps([...steps([1], 0.8), ...steps([0], 0.99), ...steps([2], 0.6)], 3, CHARS);
    expect(got.conf).toBeCloseTo(0.7);
  });
  it('cuts the spaces at the ends', () => expect(decodeSteps(steps([4, 1, 4, 2, 4]), 5, CHARS).text).toBe('a b'));
  it('gives nothing for gaps', () => expect(decodeSteps(steps([0, 0]), 2, CHARS)).toEqual({ text: '', conf: 0 }));
  it('uses only the permitted characters', () => {
    const scores = [0.01, 0.3, 0.02, 0.02, 0.02, 0.6];
    expect(decodeSteps(scores, 1, CHARS).text).toBe('亿');
    expect(decodeSteps(scores, 1, CHARS, latinMask(CHARS)).text).toBe('a');
  });
  it('never gives more characters than steps', async () => {
    await fc.assert(fc.property(fc.array(fc.integer({ min: 0, max: 5 }), { maxLength: 30 }), (ids) => {
      const got = decodeSteps(steps(ids), ids.length, CHARS);
      expect(got.text.length).toBeLessThanOrEqual(ids.length);
      expect(got.conf).toBeLessThanOrEqual(0.9 + 1e-9);
    }));
  });
});

describe('scripts', () => {
  it('finds a Latin line with some Chinese characters', () => {
    expect(isMixedScript('THE 亿ATRIX')).toBe(true);
    expect(isMixedScript('千と千尋')).toBe(false);
    expect(isMixedScript('ab千と')).toBe(false);
    for (const title of ['NARUTO -ナルト-', 'AKIRA アキラ', 'スター WARS EPISODE', 'NARUTO ナルト1', 'ONE PIECE 第1巻', 'ONE PIECE 第 １ 卷', 'NARUTO 第2期', 'GHOST IN THE SHELL 攻殻機動隊2.0']) expect(isMixedScript(title)).toBe(false);
    for (const wrong of ['THE 亿 MATRIX', 'GLA亿亿IATOR', 'HEAT亿亿']) expect(isMixedScript(wrong)).toBe(true);
    expect(isMixedScript('The Matrix')).toBe(false);
  });
  it('makes the mask', () => expect([...latinMask(CHARS)]).toEqual([1, 1, 1, 1, 1, 0]));
});
