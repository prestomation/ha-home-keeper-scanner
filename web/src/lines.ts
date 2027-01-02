// Which lines of text to read, and in which direction. Pure functions for `ocr.ts`.

import type { Reading } from './decode';
import { isTall } from './geometry';
import type { Box } from './types';

/** A spine has few lines, so this many show its direction. */
const TO_TRY = 3;

/** The largest line first. A title is large, so it is read first. */
export const largestFirst = (boxes: readonly Box[]): Box[] => [...boxes].sort((a, b) => b.w * b.h - a.w * a.h);

/** The lines to read in both directions. */
export const toTry = (boxes: readonly Box[]): Box[] => boxes.filter(isTall).slice(0, TO_TRY);

/** How much text a reading found, and how sure it is. */
const score = (readings: readonly Reading[]): number => readings.reduce((sum, r) => sum + r.conf * r.text.length, 0);

/** Does the text read down (90) or up (-90)? Most spines read down, so this wins if both are equal. */
export const direction = (down: readonly Reading[], up: readonly Reading[]): 90 | -90 => (score(down) >= score(up) ? 90 : -90);
