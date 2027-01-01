// When does a reading count? Pure rules for the frames of a moving camera.
//
// 1 frame can be blurred, so 2 readings must agree. The same item stays in the picture
// for many frames, so an item counts again only after it was away for a time.

import { normalizeText } from './title';

/** An item that was away for this long counts as a new item. */
export const AWAY_MS = 4000;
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

/** The numbers of a title, also Roman ones after the first word: they tell a sequel. */
function numbers(text: string): string {
  const [first, ...rest] = normalizeText(text).split(' ');
  return [first.replace(/\D/g, ''), ...rest.map((w) => (/^[ivx]+$/.test(w) ? w : w.replace(/\D/g, '')))]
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
  private waiting: { text: string; at: number } | null = null;
  private done: Array<{ text: string; at: number }> = [];

  /** The text if it counts now, else null. `now` is in milliseconds. */
  push(text: string | null, now: number): string | null {
    if (!text || !normalizeText(text)) return null;
    this.done = this.done.filter((d) => now - d.at < AWAY_MS);
    const known = this.done.find((d) => sameText(text, d.text));
    if (known) {
      known.at = now;
      return null;
    }
    if (!this.waiting || now - this.waiting.at >= AGREE_MS || !sameText(text, this.waiting.text)) {
      this.waiting = { text, at: now };
      return null;
    }
    this.accept(text, now);
    return text;
  }

  /** The user took a picture of this text: do not give the same item again from a frame. */
  accept(text: string, now: number): void {
    this.waiting = null;
    this.done.push({ text, at: now });
  }
}
