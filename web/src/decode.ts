// From the output of the text model to a string. Pure functions.

const CJK = /[\u3040-\u30ff\u3400-\u9fff]/g;
const WHOLE_WORD = /(^|[^\p{L}])[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー]{2,}($|[^\p{L}])/u;
/** The number of a volume or a season, as in "ONE PIECE 第1巻". */
const VOLUME = /第\s*[\d０-９]+\s*[巻卷集話话部回期季章版]/;

export interface Reading {
  text: string;
  conf: number;
}

/**
 * Read the best character of each step. Character 0 is "no character". The same
 * character in 2 steps in a row is 1 character. `allowed` limits the characters.
 */
export function decodeSteps(
  scores: ArrayLike<number>,
  steps: number,
  chars: string[],
  allowed?: ArrayLike<number>,
): Reading {
  const size = chars.length;
  let text = '';
  let sum = 0;
  let count = 0;
  let last = 0;
  for (let step = 0; step < steps; step++) {
    let best = 0;
    let score = -1;
    for (let c = 0; c < size; c++) {
      const value = scores[step * size + c];
      if (value > score && (!allowed || allowed[c])) {
        score = value;
        best = c;
      }
    }
    if (best && best !== last) {
      text += chars[best];
      sum += score;
      count++;
    }
    last = best;
  }
  return { text: text.trim(), conf: count ? sum / count : 0 };
}

/**
 * True if a line has some Chinese or Japanese characters, but fewer than half. That is
 * nearly always a wrong reading of stylized Latin letters. A word of 2 or more of them,
 * with a space, a mark or a digit around it, is a real one, as in "NARUTO -ナルト-".
 */
export function isMixedScript(text: string): boolean {
  const count = (text.match(CJK) ?? []).length;
  if (WHOLE_WORD.test(text) || VOLUME.test(text)) return false;
  return count > 0 && count * 2 < text.length;
}

/** For each character: 1 if it is not Chinese, Japanese or Korean. */
export function latinMask(chars: string[]): Uint8Array {
  return Uint8Array.from(chars, (c) => (/[\u2e80-\uffef]/.test(c) ? 0 : 1));
}
