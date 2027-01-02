// The steps of the test and its report. The report is text only: no picture is in it.

import { AI_SECONDS, HOLD_SECONDS } from './companion';

export interface Step {
  id: string;
  name: string;
  /** What the user does, and what must occur. */
  todo: string;
  good: string;
  ai?: boolean;
}

export const STEPS: Step[] = [
  { id: 'spine', name: '1 spine on a full shelf', todo: 'Choose "Spine". Point at a shelf and hold still.', good: 'The yellow frame is on the spine in the middle, and its title comes in the list.' },
  { id: 'tap', name: 'Tap another spine', todo: 'Tap a different spine in the picture. If no picture comes, tap the round button.', good: 'The frame goes to the spine that you tapped, and its title comes in the list.' },
  { id: 'turned', name: 'Text in the other direction', todo: 'Turn 1 case, so that its top is at the bottom. Scan its spine. If it is the item that you scanned last, tap the round button.', good: 'The title is correct.' },
  { id: 'dark', name: 'Weak light', todo: 'Scan 1 spine in weak light. If it is the item that you scanned last, tap the round button.', good: 'The title is correct, or the screen lets you type it.' },
  { id: 'covers', name: '3 covers in sequence', todo: 'Choose "Cover". Show 3 covers, 1 after the other. If it is the item that you scanned last, tap the round button.', good: 'You get 1 row for each cover, and no cover 2 times.' },
  { id: 'lock', name: 'Lock the phone', todo: 'Scan 1 item. Lock the phone, wait 5 seconds, and unlock it.', good: 'The picture comes back, or a button to start it shows. The list is still there.' },
  { id: 'queue', name: 'A slow AI', ai: true, todo: 'Scan 2 items 1 after the other. Tap "Read on this phone" on the second one.', good: `You can use the second item while the first one waits for ${AI_SECONDS} seconds.` },
  { id: 'remove', name: 'Remove a picture in time', ai: true, todo: `Let the camera take a picture by itself. Tap "Remove" in ${HOLD_SECONDS} seconds.`, good: 'The row is gone, and the same spine is not taken again.' },
];

export interface Reading {
  /** The time of 1 reading in milliseconds. */
  ms: number;
  title: string;
}

export interface Answer {
  result: '' | 'good' | 'bad';
  note: string;
  readings: Reading[];
  /** The pictures that were taken: the side, if it was automatic, and the best title. */
  pictures: string[];
}

export interface Results {
  phone: string;
  browser: string;
  loadMs: number;
  /** How many times the text reader started again in a scan, because it had stopped. */
  restarts: number;
  /** The test is open. If this is still true when the page loads, the page stopped. */
  open: boolean;
  stops: number;
  /** What went wrong, with the step. */
  problems: string[];
  /** What the camera did. */
  log: string[];
  answers: Record<string, Answer>;
}

export const noResults = (browser: string): Results => ({ phone: '', browser, loadMs: 0, restarts: 0, open: false, stops: 0, problems: [], log: [], answers: {} });

/** The results of the last load of the page. If the test was open, the page stopped. */
export const afterLoad = (old: Results): Results => ({ ...old, open: false, stops: old.stops + (old.open ? 1 : 0) });

/** The user deletes the results, or does the test again. The phone stays. */
export const cleared = (old: Results): Results => ({ ...noResults(old.browser), phone: old.phone, loadMs: old.loadMs });

/** The answer to a step, and the next step. "Skip" is an empty answer, which keeps an old one. */
export function answerStep(answers: Results['answers'], index: number, result: Answer['result']): { answers: Results['answers']; next: number } {
  const { id } = STEPS[index];
  const all = result ? { ...answers, [id]: { ...(answers[id] ?? noAnswer()), result } } : answers;
  return { answers: all, next: nextStep(all, index) };
}

/** What the report says about an error of the text reader. */
export function readerProblem(what: string, index: number, error: unknown, noReply: boolean): string {
  const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  return `text reader, ${what}, step ${index + 1}: ${noReply ? 'it gave no answer, so the screen closed it' : message}`;
}

/** True if there is something to see in the results. */
export const hasResults = ({ answers, problems, stops }: Results): boolean =>
  !!stops || !!problems.length || Object.values(answers).some((a) => a.result || a.readings.length || a.pictures.length);

/** The next step with no result, after this one and then from the start. It is -1 if each one has a result. */
export function nextStep(answers: Results['answers'], after = -1): number {
  const open = STEPS.map((_, i) => i).filter((i) => !answers[STEPS[i].id]?.result);
  return open.find((i) => i > after) ?? (after < 0 ? open[0] ?? -1 : -1);
}

export const noAnswer = (): Answer => ({ result: '', note: '', readings: [], pictures: [] });

export function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : Math.round((sorted[middle - 1] + sorted[middle]) / 2);
}

const MARK = { '': 'NOT DONE', good: 'GOOD', bad: 'NOT GOOD' };
const MOST_TIMES = 40;
const MOST_TITLES = 6;
const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();

/** The titles that the phone read, the most frequent first. */
function mostRead(readings: Reading[]): string {
  const counts = new Map<string, number>();
  for (const { title } of readings) counts.set(title, (counts.get(title) ?? 0) + 1);
  const all = [...counts].sort((a, b) => b[1] - a[1]);
  const shown = all.slice(0, MOST_TITLES).map(([title, n]) => `${title ? `"${oneLine(title)}"` : 'nothing'} ${n}x`);
  return shown.join(', ') + (all.length > MOST_TITLES ? `, and ${all.length - MOST_TITLES} more` : '');
}

export function report(results: Results, version: string): string {
  const lines = [
    `Home Keeper Scanner test, ${version}`,
    `Phone: ${oneLine(results.phone) || 'not given'}`,
    `Browser: ${results.browser}`,
    `Text reader loaded in ${Math.round(results.loadMs)} ms. It stopped and started again ${results.restarts} time(s).`,
    `The page stopped, or was loaded again, ${results.stops} time(s) during the test.`,
    ...results.problems.map((p) => `Problem: ${oneLine(p)}`),
    '',
  ];
  STEPS.forEach((step, i) => {
    const { result, note, readings, pictures } = results.answers[step.id] ?? noAnswer();
    lines.push(`${i + 1}. ${step.name}: ${MARK[result]}`);
    if (note.trim()) lines.push(`   Note: ${oneLine(note)}`);
    for (const picture of pictures) lines.push(`   Picture: ${oneLine(picture)}`);
    if (readings.length) {
      const times = readings.map((r) => Math.round(r.ms));
      lines.push(`   ${times.length} readings, middle ${median(times)} ms, slowest ${Math.max(...times)} ms`);
      lines.push(`   Times: ${times.slice(0, MOST_TIMES).join(', ')}${times.length > MOST_TIMES ? ', …' : ''}`);
      lines.push(`   Read: ${mostRead(readings)}`);
    }
  });
  if (results.log.length) lines.push('', 'Camera:', ...results.log.slice(-20).map((l) => `   ${oneLine(l)}`));
  return lines.join('\n');
}
