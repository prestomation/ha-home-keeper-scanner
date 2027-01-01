import { beforeEach, describe, expect, it } from 'vitest';

import { AI_SECONDS, DemoCompanion, HOLD_SECONDS, PHONE, PRETEND_AI, nice } from '../demo/companion';
import { STEPS, hasResults, median, nextStep, noAnswer, report, type Results } from '../demo/report';
import type { ScanState } from '../src/screen';

let now = 0;
let seen: ScanState;
const make = (reader = PRETEND_AI): DemoCompanion => new DemoCompanion(reader, () => now, (s) => (seen = s), () => 'blob:x');
const add = (c: DemoCompanion, id: string, title = 'NIGHT FERRY', auto = false): Promise<void> =>
  c.send({ do: 'add', id, auto, side: 'spine', photo: new Blob(), text: title, titles: title ? [title] : [] });
const pass = (c: DemoCompanion, seconds: number): void => {
  for (let i = 0; i < seconds; i++) {
    now++;
    c.tick();
  }
};
const states = (): string[] => seen.rows.map((r) => r.state);

beforeEach(() => {
  now = 100;
});

describe('the companion of the test page', () => {
  it('has the result at once with the phone', async () => {
    const c = make(PHONE);
    await add(c, 'a');
    await add(c, 'a');
    await add(c, 'b', '');
    expect(seen.rows.map((r) => [r.state, r.by, r.fields.title, r.note])).toEqual([['ready', 'phone', 'Night Ferry', ''], ['failed', '', undefined, 'scan_no_title']]);
    await c.send({ do: 'confirm', id: 'a', choice: null });
    expect([seen.added[0].title, seen.added[0].by, seen.rows.length, await c.photo('a')]).toEqual(['Night Ferry', 'phone', 1, 'blob:x']);
  });
  it('asks the AI for 1 row at a time', async () => {
    const c = make();
    await add(c, 'a');
    await add(c, 'b', 'SALT ROAD');
    pass(c, 1);
    expect(states()).toEqual(['reading', 'waiting']);
    pass(c, AI_SECONDS);
    expect([states(), seen.rows[0].by, seen.rows[0].reader_name]).toEqual([['ready', 'waiting'], 'ai', PRETEND_AI.name]);
    pass(c, 1);
    expect(states()).toEqual(['ready', 'reading']);
  });
  it('holds an automatic picture, so the user can remove it', async () => {
    const c = make();
    await add(c, 'a', 'NIGHT FERRY', true);
    expect(seen.rows[0].hold).toBe(HOLD_SECONDS);
    pass(c, HOLD_SECONDS - 1);
    expect(states()).toEqual(['waiting']);
    await c.send({ do: 'remove', id: 'a' });
    pass(c, 30);
    expect(seen.rows).toEqual([]);
  });
  it('offers the answer that comes after the phone text', async () => {
    const c = make();
    await add(c, 'a');
    pass(c, 1);
    await c.send({ do: 'phone_result', id: 'a', texts: {}, titles: ['NIGHT FERRY 2'] });
    expect([seen.rows[0].by, seen.rows[0].later]).toEqual(['phone', 0]);
    await add(c, 'b');
    pass(c, AI_SECONDS);
    expect([seen.rows[0].later, seen.rows[0].by]).toEqual([1, 'phone']);
    await c.send({ do: 'show_newest', id: 'a' });
    expect([seen.rows[0].later, seen.rows[0].by]).toEqual([0, 'ai']);
  });
  it('waits for the back, stops, and tries again', async () => {
    const c = make();
    await add(c, 'a');
    await c.send({ do: 'wait_for_back', id: 'a', on: true });
    pass(c, 30);
    expect(states()).toEqual(['waiting']);
    await c.send({ do: 'add_photo', id: 'a', photo_id: 'p', side: 'back', photo: new Blob(), text: '', titles: [] });
    pass(c, 1);
    expect([states(), seen.rows[0].photos.length]).toEqual([['reading'], 2]);
    await c.send({ do: 'stop', id: 'a', request_id: '1' });
    pass(c, 30);
    expect([states(), seen.rows[0].note]).toEqual([['failed'], 'scan_stopped']);
    await c.send({ do: 'try_again', id: 'a' });
    pass(c, 1);
    expect(states()).toEqual(['reading']);
  });
  it('keeps a row as it was if the phone finds no title', async () => {
    const c = make();
    await add(c, 'a');
    await add(c, 'b', 'SALT ROAD');
    pass(c, 1);
    for (const id of ['a', 'b']) await c.send({ do: 'phone_result', id, texts: {}, titles: [] });
    expect(states()).toEqual(['reading', 'waiting']);
    pass(c, AI_SECONDS);
    expect(seen.rows[0].fields.title).toBe('Night Ferry');
  });
  it('writes a title as a person does', () => {
    expect([nice('THE LAST ÉCLAIR'), nice("DON'T LOOK (NOW)")]).toEqual(['The Last Éclair', "Don't Look (Now)"]);
  });
});

describe('the report', () => {
  const results = (): Results => ({ phone: 'Pixel 8\nx', browser: 'Chrome', loadMs: 900.4, readers: 2, open: false, stops: 1, problems: ['text reader,\nstart'], log: ['opened'], answers: {} });
  it('says each step, also one that was not done', () => {
    const r = results();
    r.answers.spine = { ...noAnswer(), result: 'bad', note: ' wrong\n title ', readings: [{ ms: 300.2, title: '' }, { ms: 500, title: 'HEAT' }, { ms: 410, title: 'HEAT' }], pictures: ['spine, automatic, "HEAT"'] };
    const text = report(r, '1 (abc)');
    expect(text).toContain('Phone: Pixel 8 x\n');
    expect(text).toContain('1. 1 spine on a full shelf: NOT GOOD\n   Note: wrong title\n   Picture: spine, automatic, "HEAT"\n   3 readings, middle 410 ms, slowest 500 ms\n   Times: 300, 500, 410\n   Read: "HEAT" 2x, nothing 1x\n');
    expect(text.match(/NOT DONE/g)).toHaveLength(STEPS.length - 1);
    expect(text).toMatch(/It started 2 time\(s\)[\s\S]*again, 1 time[\s\S]*Problem: text reader, start\n[\s\S]*Camera:\n {3}opened$/);
  });
  it('finds the next open step, and knows if there are results', () => {
    const r = results();
    Object.assign(r, { stops: 0, problems: [] });
    expect([nextStep({}), nextStep({}, 2), nextStep({}, STEPS.length - 1), hasResults(r)]).toEqual([0, 3, -1, false]);
    r.answers = Object.fromEntries(STEPS.map((s) => [s.id, { ...noAnswer(), result: 'good' as const }]));
    expect([nextStep(r.answers), nextStep(r.answers, 1), hasResults(r)]).toEqual([-1, -1, true]);
    r.answers.dark.result = '';
    expect([nextStep(r.answers), nextStep(r.answers, 3)]).toEqual([3, -1]);
    r.answers = { spine: { ...noAnswer(), readings: [{ ms: 1, title: '' }] } };
    expect(hasResults(r)).toBe(true);
  });
  it('cuts a long list of times and counts them all', () => {
    const r = results();
    r.answers.spine = { ...noAnswer(), readings: Array.from({ length: 50 }, () => ({ ms: 7, title: '' })) };
    expect(report(r, '')).toMatch(/50 readings[^\n]*\n {3}Times: (7, ){39}7, …\n/);
    expect([median([1, 2]), median([3, 1, 2])]).toEqual([2, 2]);
  });
});
