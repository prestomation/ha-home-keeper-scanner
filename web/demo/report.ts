// The steps of the test and its report. The report is text only: no picture is in it.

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
  { id: 'tap', name: 'Tap another spine', todo: 'Tap a different spine in the picture, then the round button.', good: 'The frame goes to the spine that you tapped, and its title comes in the list.' },
  { id: 'turned', name: 'Text in the other direction', todo: 'Turn 1 case, so that its top is at the bottom. Scan its spine.', good: 'The title is correct.' },
  { id: 'dark', name: 'Weak light', todo: 'Scan 1 spine in weak light.', good: 'The title is correct, or the screen lets you type it.' },
  { id: 'covers', name: '3 covers in sequence', todo: 'Choose "Cover". Show 3 covers, 1 after the other.', good: 'You get 1 row for each cover, and no cover 2 times.' },
  { id: 'lock', name: 'Lock the phone', todo: 'Lock the phone, wait 5 seconds, and unlock it.', good: 'The picture comes back, or a button to start it shows. The list is still there.' },
  { id: 'queue', name: 'A slow AI', ai: true, todo: 'Scan 2 items 1 after the other. Tap "Read on this phone" on the second one.', good: 'You can use the second item while the first one waits for 20 seconds.' },
  { id: 'remove', name: 'Remove a picture in time', ai: true, todo: 'Let the camera take a picture by itself. Tap "Remove" in 5 seconds.', good: 'The row is gone, and the same spine is not taken again.' },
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
  /** More than 1 means that the page started again during the test. */
  starts: number;
  answers: Record<string, Answer>;
}

export const noAnswer = (): Answer => ({ result: '', note: '', readings: [], pictures: [] });

export function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : Math.round((sorted[middle - 1] + sorted[middle]) / 2);
}

const MARK = { '': 'NOT DONE', good: 'GOOD', bad: 'NOT GOOD' };
const MOST_TIMES = 40;
const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();

export function report(results: Results, version: string, log: string[]): string {
  const lines = [
    `Home Keeper Scanner test, ${version}`,
    `Phone: ${oneLine(results.phone) || 'not given'}`,
    `Browser: ${results.browser}`,
    `Text reader loaded in ${Math.round(results.loadMs)} ms. The page started ${results.starts} time(s).`,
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
    }
  });
  if (log.length) lines.push('', 'Camera:', ...log.slice(-20).map((l) => `   ${oneLine(l)}`));
  return lines.join('\n');
}
