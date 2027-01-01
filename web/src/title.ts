// Title candidates from the text of a cover, a spine or a back. Pure functions.
//
// The rules use no AI and no list of titles. The largest text that is not a format
// word or a rating is the best candidate. A search then finds the item.

import type { Candidate, TextLine } from './types';

/** Words of the package. A line of only these words is not a title. */
const PACKAGE_WORDS = new Set(
  `dvd video bluray blu ray disc disk discs uhd 4k ultra hd hdr dolby digital dts surround
  stereo mono ntsc pal region widescreen fullscreen anamorphic letterbox vhs hifi cd compact
  audio lp collectors edition features feature anniversary
  steelbook remastered unrated extended rated pg nr tv esrb
  pegi cero usk bbfc fsk ps1 ps2 ps3 ps4 ps5 playstation xbox 360 nintendo
  wii ds 3ds gamecube sega sony microsoft ea activision paramount mgm warner bros
  disney pictures entertainment studios volume vol season set includes
  recommended audiences parental guidance exhibition classification isbn penguin harpercollins collins`
    .trim()
    .split(/\s+/),
);
/** Words of the package that are also titles, such as "Home", "The Box" and "Everyone". */
const WEAK_WORDS = new Set(
  `collector special deluxe limited r u ma g m mature teen everyone one series switch
  universal home box exclusive only persons under years over general for`
    .trim()
    .split(/\s+/),
);
const SMALL_WORDS = new Set('the a an of and in on to with'.split(' '));
/** "Vol. 2", "Season Two", "III" or "12": it tells which part of a series this is. */
const PART =
  /^(?:(vol|volume|season|part|book|chapter|episode|series|no|band|teil|staffel|tome|saison|partie|parte|temporada) )?(\p{Nd}{1,3}|[ivx]+|one|two|three|four|five|six|seven|eight|nine|ten)$/u;
const MIN_CONF = 0.5;
const MAX_LINES = 6;
/** The score of a line that looks like a code is multiplied by this. */
const DOUBT = 0.5;

/**
 * The text for a comparison: small letters, no accents, no marks. Only the accents of
 * Latin, Greek and Cyrillic go away, because a mark of Hindi or Japanese is a sound.
 */
export function normalizeText(text: string): string {
  return text
    .normalize('NFKD')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .normalize('NFC')
    .replace(/ß/g, 'ss')
    .replace(/ø/g, 'o')
    .replace(/[’'`´]/g, '')
    .replace(/[&+]/g, ' and ')
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ')
    .trim();
}

const all = (words: string[], ...sets: Array<Set<string>>): boolean =>
  words.every((w) => /^\d{1,3}$/.test(w) || sets.some((s) => s.has(w)));

/** True if a line is not a title: package words, a web address, a time or a long code. */
export function isNoise(text: string): boolean {
  const words = normalizeText(text).split(' ').filter(Boolean);
  const letters = (text.match(/\p{L}/gu) ?? []).length;
  const digits = (text.match(/\p{N}/gu) ?? []).length;
  if (words.length === 0) return true;
  if (letters < 2 && !/^\d{1,2}\/\d{1,2}\/\d{2}$/.test(text.trim())) {
    if (digits > 4 || (digits === 0 && !/\p{Script=Han}/u.test(text))) return true;
  }
  if (words.some((w) => PACKAGE_WORDS.has(w)) && all(words, PACKAGE_WORDS, WEAK_WORDS, SMALL_WORDS)) {
    return true;
  }
  if (/\d:\d\d/.test(text) && !/\p{L}{4}/u.test(text)) return true;
  return /(https?:|www\.|\.com\b|©|\(c\))/i.test(text);
}

/**
 * True if a line looks like a code, a number or a word of the package, such as "D2 34567",
 * "1917" or "Home". Some of them are titles, so the line stays, with a low score.
 */
export function isDoubtful(text: string): boolean {
  const line = text.trim();
  const words = normalizeText(line).split(' ').filter(Boolean);
  if (words.some((w) => WEAK_WORDS.has(w)) && all(words, WEAK_WORDS, SMALL_WORDS)) return true;
  if (/^[A-Z]{4,}[\s-]?\d{1,2}$/.test(line)) return false;
  return /^[A-Z]{0,8}[\s-]*\d[\dA-Z\s./-]*$/.test(line) && !/\d.*[A-Z]{3}/.test(line);
}

/** True if a line only tells the part of a series. With `word`, a number alone is not enough. */
export function isPart(text: string, word = false): boolean {
  const found = PART.exec(normalizeText(text));
  if (!found) return false;
  return !!found[1] || (!word && /^(\p{Nd}+|[ivx]+)$/u.test(found[2]));
}

/** True if `b` continues `a`: in the same row, or in the next row. */
function continues(a: TextLine, b: TextLine, minRatio: number): boolean {
  if ((a.turn ?? 0) !== (b.turn ?? 0)) return false;
  const small = Math.min(a.h, b.h);
  const large = Math.max(a.h, b.h);
  if (small / large < minRatio) return false;
  const overlapX = Math.min(a.x + a.w / 2, b.x + b.w / 2) - Math.max(a.x - a.w / 2, b.x - b.w / 2);
  const overlapY = Math.min(a.y + a.h / 2, b.y + b.h / 2) - Math.max(a.y - a.h / 2, b.y - b.h / 2);
  if (overlapY > 0.5 * small) return -overlapX < 1.1 * large;
  return overlapX > 0.3 * Math.min(a.w, b.w) && -overlapY < 0.75 * large;
}

/**
 * The lines in reading order: rows from the top, and each row from the left. Level text
 * and turned text have different coordinates, so the turned text comes last.
 */
export function readingOrder(lines: TextLine[]): TextLine[] {
  const turns = [...new Set(lines.map((l) => l.turn ?? 0))].sort((a, b) => Math.abs(a) - Math.abs(b));
  return turns.flatMap((turn) => inRows(lines.filter((l) => (l.turn ?? 0) === turn)));
}

function inRows(lines: TextLine[]): TextLine[] {
  const rows: Array<{ y: number; h: number; lines: TextLine[] }> = [];
  for (const line of [...lines].sort((a, b) => a.y - b.y)) {
    const row = rows.find((r) => Math.abs(r.y - line.y) < 0.5 * Math.max(r.h, line.h));
    if (row) row.lines.push(line);
    else rows.push({ y: line.y, h: line.h, lines: [line] });
  }
  return rows.flatMap((r) => r.lines.sort((a, b) => a.x - b.x));
}

/** Groups of lines that are near each other and have about the same size. */
function blocks(lines: TextLine[], minRatio: number): TextLine[][] {
  const left = new Set([...lines].sort((a, b) => b.h - a.h));
  const out: TextLine[][] = [];
  for (const first of left) {
    left.delete(first);
    const block = [first];
    for (const line of block) {
      for (const other of left) {
        if (!continues(line, other, minRatio)) continue;
        left.delete(other);
        block.push(other);
      }
    }
    out.push(readingOrder(block));
  }
  return out;
}

const area = (line: TextLine): number => line.w * line.h;
const joined = (lines: TextLine[]): string =>
  lines.map((l) => l.text).join(' ').replace(/\s+/g, ' ').trim();

/** The title candidates, best first, with at most `max` items and no doubles. */
export function titleCandidates(lines: TextLine[], max = 6): Candidate[] {
  const clear = lines.filter((l) => l.conf >= MIN_CONF && l.w > 0 && l.h > 0);
  const parts = clear.filter((l) => isPart(l.text));
  const good = clear.filter((l) => !isPart(l.text) && !isNoise(l.text));
  const numbers = parts.filter((l) => !isPart(l.text, true));
  const tallest = Math.max(0, ...[...good, ...numbers].map((l) => l.h));
  const largest = Math.max(0, ...[...good, ...numbers].map(area));
  const out = new Map<string, Candidate>();
  const put = (text: string, score: number): void => {
    const key = normalizeText(text);
    if ((out.get(key)?.score ?? -1) < score) out.set(key, { text, score });
  };
  const add = (block: TextLine[], weight: number): void => {
    if (block.length > MAX_LINES) return;
    const text = joined(block);
    const key = normalizeText(text);
    const letters = key.replace(/ /g, '').length;
    const total = block.reduce((sum, l) => sum + area(l), 0);
    const mean = (value: (l: TextLine) => number): number =>
      block.reduce((sum, l) => sum + value(l) * area(l), 0) / total;
    let score = weight * (mean((l) => l.h) / tallest) * mean((l) => l.conf) ** 2;
    score *= Math.sqrt(Math.min(1, total / largest));
    if (letters < 4) score *= 0.6;
    if (isDoubtful(text)) score *= DOUBT;
    if (key.split(' ').length > 9) score *= 0.5;
    put(text, score);
    const near = parts.filter((p) =>
      block.some((l) => continues(l, p, isPart(p.text, true) ? 0.2 : 0.5)),
    );
    if (near.length > 0) put(joined(readingOrder([...block, ...near])), score * 1.02);
  };
  for (const block of blocks(good, 0.6)) add(block, 1.05);
  for (const block of blocks(good, 0.3)) add(block, 0.95);
  for (const line of good) add([line], 0.9);
  for (const line of numbers) put(line.text.trim(), 0.9 * (line.h / tallest) * line.conf ** 2 * DOUBT * 0.6);
  return [...out.values()].sort((a, b) => b.score - a.score).slice(0, max);
}

/** All the text in reading order, 1 line for each row, for the AI. */
export function plainText(lines: TextLine[], maxLength = 2000): string {
  return readingOrder(lines.filter((l) => l.conf >= MIN_CONF))
    .map((l) => l.text)
    .join('\n')
    .slice(0, maxLength);
}
