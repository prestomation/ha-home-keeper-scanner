// When does a reading count? Pure rules for the frames of a moving camera.
//
// 1 frame can be blurred, so 2 readings must agree. The same item stays in the picture
// for many frames, so an item counts again only after it was away for a time.

import { normalizeText } from './title';

/** An item that was away for this long counts as a new item. */
export const AWAY_MS = 8000;
/** 2 readings that are further apart than this do not confirm each other. */
export const AGREE_MS = 6000;

/** The number of letters to change, add or remove to get from `a` to `b`. */
export function editDistance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next.push(Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)));
    }
    row = next;
  }
  return row[b.length];
}

const WORDS = [
  ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'],
  ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth', 'eleventh', 'twelfth'],
  ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十'],
];
const WORD_NUMBERS = new Map(WORDS.flatMap((list) => list.map((w, i) => [w, String(i + 1)] as const)));

/**
 * The numbers of a title, which tell a sequel. A digit inside a word is a wrong letter, as
 * in "GLADIAT0R". After the first word, "II", "ll" and "I1" are the same Roman number.
 */
function numbers(text: string): string {
  return normalizeText(text.replace(/\|/g, 'I'))
    .split(' ')
    .map((word, i) => {
      const named = WORD_NUMBERS.get(word);
      if (named) return named;
      if (i > 0 && /^[ivxl1]+$/.test(word) && /[ivxl]/.test(word)) return word.replace(/[l1]/g, 'i');
      return (word.match(/^\p{Nd}+|\p{Nd}+$/gu) ?? []).join(' ');
    })
    .filter(Boolean)
    .join(' ');
}

/** True if 2 readings are of the same text: at most 1 wrong letter in 5, and the same numbers. */
export function sameText(a: string, b: string): boolean {
  const x = normalizeText(a).replace(/ /g, '');
  const y = normalizeText(b).replace(/ /g, '');
  const longest = Math.max(x.length, y.length);
  return longest > 0 && numbers(a) === numbers(b) && editDistance(x, y) * 5 <= longest;
}

/**
 * Takes the best text of each frame, and gives each item 1 time.
 *
 * 2 titles with 1 letter between them, such as "Alien" and "Aliens", look like 1 item with
 * a wrong letter. The user takes the second one with the camera button.
 */
export class FrameGate {
  private waiting: Array<{ text: string; at: number }> = [];
  private done: Array<{ text: string; at: number }> = [];

  /**
   * The text if it counts now, else null. `now` is in milliseconds. The item that counted
   * last never counts 2 times in a row, however long it was away.
   */
  push(text: string | null, now: number): string | null {
    if (!text || !normalizeText(text)) return null;
    this.done = this.done.filter((d, i) => i === this.done.length - 1 || now - d.at < AWAY_MS);
    const known = this.done.find((d) => sameText(text, d.text));
    if (known) {
      known.at = now;
      return null;
    }
    this.waiting = this.waiting.filter((w) => now - w.at < AGREE_MS);
    if (!this.waiting.some((w) => sameText(text, w.text))) {
      this.waiting.push({ text, at: now });
      return null;
    }
    this.accept(text, now);
    return text;
  }

  /** The user took a picture of this text: do not give the same item again from a frame. */
  accept(text: string, now: number): void {
    this.waiting = this.waiting.filter((w) => !sameText(text, w.text));
    this.done = this.done.filter((d) => !sameText(text, d.text));
    this.done.push({ text, at: now });
  }
}
