import { describe, expect, it, vi } from 'vitest';
import { CompareView, type Difference } from '../src/screen/compare';
import { aboutText, button, choices, esc, timeText } from '../src/screen/html';
import { RowList } from '../src/screen/list';
import { rowHtml, rowTitle, subText, type RowView } from '../src/screen/rows';
import { ScanSettings, readAgainQuestion, usedNow, type ScanSettingsHost, type ScanSettingsState } from '../src/screen/settings';
import { addedHtml, summaryOf } from '../src/screen/summary';
import { languageTag, loadTexts, texts } from '../src/screen/text';
import type { ScanAdded, ScanReader, ScanRow, ScanState } from '../src/screen/types';

const say = texts();
const AI: ScanReader = { ai: true, name: 'Gemma', pictures: true, problem: '', why: '' };
const PHONE: ScanReader = { ai: false, name: '', pictures: false, problem: '', why: 'ai_gone' };
const row = (more: Partial<ScanRow> = {}): ScanRow => ({
  id: 'r', state: 'ready', note: '', photos: [{ file: 'a.jpg', side: 'cover' }], fields: { title: 'Heat', year: 1995 }, certainty: 0.9,
  by: 'ai', reader_name: 'Gemma', other_home: '', item_id: null, request_id: null, passed: null, left: null, hold: 0, later: 0, ...more,
});
const view = (more: Partial<RowView> = {}): RowView => ({ say, reader: AI, since: 0, ...more });
const el = (html: string): HTMLElement => {
  const box = document.createElement('div');
  box.innerHTML = html;
  return box;
};
const acts = (r: ScanRow, v = view()): string[] => [...el(rowHtml(r, v)).querySelectorAll<HTMLElement>('[data-act]')].map((b) => b.dataset.act as string);
const tag = (r: ScanRow, v = view()): string => el(rowHtml(r, v)).querySelector('.hks-tag')?.textContent ?? '';
const tick = (): Promise<void> => new Promise((done) => setTimeout(done));
const BAD = '<img src=x onerror=alert(1)>"\'&';

describe('html', () => {
  it('makes text safe', () => {
    expect(esc(BAD)).toBe('&lt;img src=x onerror=alert(1)&gt;&quot;&#39;&amp;');
    expect([esc(null), esc(undefined), esc(0)]).toEqual(['', '', '0']);
    expect(el(button(BAD, 'x', 'text', { id: BAD })).querySelector('button')?.dataset.id).toBe(BAD);
    expect(el(choices('x', BAD, BAD, [[BAD, BAD], ['b', 'B']])).querySelectorAll('[aria-checked=true]')).toHaveLength(1);
  });
  it.each([[0, '0 s'], [59.4, '59 s'], [59.6, '1 min'], [80, '1 min 20 s'], [605, '10 min'], [-3, '0 s']])('shows %d seconds as %s', (n, want) => {
    expect(timeText(say, n as number)).toBe(want);
  });
  it.each([[0, '10 s'], [11, '20 s'], [59, '1 min'], [60, '1 min'], [61, '2 min']])('shows about %d seconds as %s', (n, want) => {
    expect(aboutText(say, n as number)).toBe(want);
  });
});

describe('texts', () => {
  it('finds the language', () => {
    expect(['de', 'DE-at', 'pt_PT', 'zh-Hans', 'zh-Hant', 'xx', 'en-GB'].map(languageTag)).toEqual(['de', 'de', 'pt-BR', 'zh-Hans', 'zh-Hans', 'en', 'en']);
  });
  it('uses the plural, English and the key, in this order', () => {
    const t = texts({ 'x.few': '{n} few', 'x.other': '{n} other', y: 'own {n}' }, 'pl');
    expect([t('x', { n: 2 }), t('x', { n: 5 }), t('y', { n: 1 }), t('none')]).toEqual(['2 few', '5 other', 'own 1', 'none']);
    expect([t('action.use_fields', { n: 1 }), t('action.use_fields', { n: 2 }), t('reader.ai')]).toEqual(['Use 1 field', 'Use 2 fields', 'Reading with AI: {name}']);
  });
  it('loads a language', async () => {
    expect((await loadTexts('en'))('scan.cover')).toBe('Cover');
    expect((await loadTexts('de'))('scan.cover')).not.toBe('scan.cover');
  });
});

describe('a row', () => {
  it('has the actions of its state', () => {
    expect(acts(row())).toEqual(['remove', 'type', 'confirm']);
    expect(acts(row({ state: 'failed', by: '' }))).toEqual(['remove', 'phone', 'back-side', 'type', 'again']);
    expect(acts(row({ state: 'failed', photos: [] }), view({ reader: PHONE }))).toEqual(['remove', 'type']);
    expect(acts(row({ state: 'reading' }))).toEqual(['remove', 'phone', 'stop']);
    expect(acts(row({ state: 'waiting' }))).toEqual(['remove', 'back-side', 'phone']);
    expect(acts(row({ item_id: 'i' }))).toEqual(['remove', 'compare']);
    for (const note of ['scan_ai_failed', 'scan_stopped', 'scan_not_saved']) expect(acts(row({ note, by: 'phone' }))).toEqual(['remove', 'again', 'type', 'confirm']);
    expect(acts(row({ by: 'phone' }))).toContain('again');
    expect(acts(row({ certainty: 0.5 }))).toEqual(['remove', 'back-side', 'type', 'confirm']);
    expect(acts(row(), view({ local: 'changed', reader: { ...PHONE, problem: 'ai_gone' } }))).toEqual(['drop-local']);
    expect(acts(row({ by: 'phone', note: 'x' }), view({ reader: PHONE }))).not.toContain('again');
    expect(acts(row({ later: 1 }))).toEqual(['remove', 'newest', 'type', 'confirm']);
  });
  it('can be removed with no question before it goes to the AI', () => {
    const held = row({ state: 'waiting', hold: 5 });
    expect(acts(held)).toEqual(['back-side', 'undo']);
    expect(acts(held, view({ since: 5 }))).toEqual(['remove', 'back-side', 'phone']);
    expect([0, 4.5, 6].map((since) => subText(held, view({ since })))).toEqual(['Goes to the AI in 5 s', 'Goes to the AI in 1 s', 'Goes to the AI soon']);
  });
  it('asks for the back only if an AI gets pictures and there is none', () => {
    const waits = { state: 'waiting' } as const;
    expect(acts(row(waits), view({ reader: { ...AI, pictures: false } }))).not.toContain('back-side');
    expect(acts(row({ ...waits, photos: [{ file: 'b', side: 'back' }] }))).not.toContain('back-side');
  });
  it('says what happens now', () => {
    expect(subText(row({ state: 'waiting' }), view())).toBe('Waits for its turn');
    expect(subText(row({ state: 'waiting', left: 300 }), view({ since: 100 }))).toBe('Result in about 4 min');
    expect(subText(row({ state: 'reading', passed: 80, left: 100 }), view())).toBe('Reading for 1 min 20 s. About 2 min more.');
    expect(subText(row({ state: 'reading', passed: 80, left: 5 }), view({ since: 6 }))).toBe('Reading for 1 min 26 s.');
    expect(subText(row({ state: 'failed', note: 'scan_ai_failed' }), view())).toBe('The AI gave an error.');
    expect(subText(row({ fields: { title: 'Heat', format: 'DVD', year: 1995 }, note: 'scan_stopped' }), view())).toBe('DVD · 1995. The reading was stopped.');
    // The phone gave this result, and the AI still has a request.
    const both = row({ fields: { title: 'Heat', year: 1995 }, by: 'phone', request_id: 'q1', passed: 60 });
    expect(subText(both, view({ since: 5 }))).toBe('1995. Reading for 1 min 5 s.');
    expect(acts(both)).toContain('stop');
    expect(subText(row(), view({ phoneBusy: true }))).toBe('This phone reads the photo');
    expect(subText(row(), view({ local: 'unsaved' }))).toBe('Not saved. Is Home Assistant connected?');
  });
  it('has a tag', () => {
    expect([tag(row()), tag(row({ certainty: 0.69 })), tag(row({ state: 'failed' })), tag(row({ state: 'waiting', certainty: 0 })), tag(row({ state: 'reading' }))])
      .toEqual(['Ready to confirm', 'Not sure', 'Failed', 'Waiting', 'Reading']);
    expect([tag(row(), view({ local: 'saving' })), tag(row(), view({ local: 'unsaved' }))]).toEqual(['Saving', 'Failed']);
  });
  it('has only the actions that work while it is not saved', () => {
    expect(acts(row(), view({ local: 'saving' }))).toEqual([]);
    for (const local of ['unsaved', 'changed'] as const) expect(acts(row(), view({ local }))).toEqual(['drop-local', 'send-local']);
  });
  it('shows the other choices only for a result', () => {
    const choicesOf = [1, 2, 3, 4, 5].map((n) => ({ id: `c${n}`, title: `T${n}`, sub: '' }));
    const ids = (r: ScanRow): unknown[] => [...el(rowHtml(r, view())).querySelectorAll<HTMLElement>('[data-choice]')].map((b) => b.dataset.choice);
    expect(ids(row({ choices: choicesOf }))).toEqual(['c2', 'c3', 'c4']);
    expect(ids(row({ choices: choicesOf, state: 'reading' }))).toEqual([]);
    // The companion looks for the record of the title, and each choice is a confirm.
    const searching = row({ choices: choicesOf, searching: true });
    expect([ids(searching), acts(searching), tag(searching)]).toEqual([[], ['remove'], 'Reading']);
    expect(rowTitle(say, row({ choices: choicesOf }))).toBe('T1');
    expect(rowTitle(say, row({ fields: {} }))).toBe('New scan');
  });
  it('says that the item belongs to another companion', () => {
    expect(rowHtml(row({ other_home: 'Home Keeper Library' }), view())).toContain('This looks like an item for Home Keeper Library.');
    expect(rowHtml(row({ other_home: 'Home Keeper Library', state: 'waiting' }), view())).not.toContain('an item for');
  });
  it('never makes HTML from a text of a cover', () => {
    const bad = row({ id: BAD, fields: { title: BAD }, choices: [{ id: BAD, title: BAD, sub: BAD }, { id: BAD, title: BAD, sub: BAD }], other_home: BAD });
    for (const html of [rowHtml(bad, view({ photo: BAD })), rowHtml(bad, view({ typing: true }))]) {
      expect(el(html).querySelectorAll('[onerror]')).toHaveLength(0);
    }
    const added: ScanAdded = { id: BAD, title: BAD, sub: BAD, file: '', by: 'ai', reader_name: BAD, certainty: 1 };
    expect(el(addedHtml(added, say, BAD)).querySelectorAll('[onerror]')).toHaveLength(0);
  });
});

describe('the summary', () => {
  const added = (id: string, by: '' | 'ai' | 'phone', certainty: number): ScanAdded => ({ id, title: id, sub: '', file: '', by, reader_name: 'G', certainty });
  const state: ScanState = {
    place: '', reader: AI, auto: true,
    rows: [row({ id: 'w', state: 'waiting', certainty: 0, by: '' }), row({ id: 'sure' }), row({ id: 'p', by: 'phone', certainty: 0.6 }), row({ id: 'f', state: 'failed', certainty: 0, by: '' })],
    added: [added('a', 'ai', 0.9), added('b', 'phone', 0.4), added('typed', '', 0)],
  };
  const ids = (filter: 'all' | 'not_sure' | 'phone'): string[][] => {
    const got = summaryOf(state, filter);
    return [got.open.map((r) => r.id), got.added.map((r) => r.id)];
  };
  it('has the least sure first and the rows that wait last', () => {
    expect(ids('all')).toEqual([['f', 'p', 'sure', 'w'], ['typed', 'b', 'a']]);
    expect(ids('not_sure')).toEqual([['f', 'p'], ['b']]);
    expect(ids('phone')).toEqual([['p'], ['b']]);
  });
  it('says how an added item was read', () => {
    const text = (a: ScanAdded): string => el(addedHtml(a, say)).textContent ?? '';
    expect([text(added('a', 'ai', 0.9)), text(added('b', 'phone', 0.4)), text(added('c', '', 0))]).toEqual(['aRead by GAdded', 'bRead on this phoneNot sure', 'cAdded']);
  });
});

describe('RowList', () => {
  it('keeps the element, the order, the focus and the typed text', () => {
    const root = document.createElement('ul');
    document.body.append(root);
    const list = new RowList(root);
    const item = (key: string, text = ''): { key: string; html: string; sub: string } =>
      ({ key, html: `<li id="${key}"><input><button data-act="x">${text}</button><small data-sub></small></li>`, sub: `sub ${key}` });
    list.show([item('a'), item('b')]);
    const [a, b] = [...root.children];
    (b.querySelector('input') as HTMLInputElement).value = 'typed';
    b.querySelector('input')?.focus();
    list.show([item('c'), item('b'), { ...item('a'), sub: 'later' }]);
    expect([...root.children].map((c) => c.id)).toEqual(['c', 'b', 'a']);
    expect(root.children[2]).toBe(a);
    expect(a.querySelector('small')?.textContent).toBe('later');
    list.show([item('b', 'new')]);
    expect([root.children.length, root.querySelector('input')?.value, document.activeElement === root.querySelector('input')]).toEqual([1, 'typed', true]);
    root.querySelector('button')?.focus();
    list.show([item('b', 'newer')]);
    expect(document.activeElement?.textContent).toBe('newer');
    // A choice is not another choice, and a row that is gone gives the focus to the next one.
    const choice = (c: string, photo: string): { key: string; html: string } =>
      ({ key: 'b', html: `<li tabindex="-1" id="b">${photo}<button data-act="choose" data-choice="1"></button><button data-act="choose" data-choice="${c}"></button></li>` });
    list.show([choice('2', '')]);
    root.querySelector<HTMLElement>('[data-choice="2"]')?.focus();
    list.show([choice('2', 'p')]);
    expect((document.activeElement as HTMLElement).dataset.choice).toBe('2');
    list.show([choice('3', 'p')]);
    expect(document.activeElement?.id).toBe('b');
    list.show([{ key: 'n', html: '<li tabindex="-1" id="n"></li>' }]);
    expect(document.activeElement?.id).toBe('n');
    root.remove();
  });
});

describe('CompareView', () => {
  // A check box gives no event if it is not on the page.
  const onPage = (element: HTMLElement): HTMLElement => document.body.appendChild(element);
  const differences: Difference[] = [
    { field: 'title', old: BAD, new: 'Heat', by_hand: false, selected: true },
    { field: 'year', old: null, new: 0, by_hand: true, selected: false },
  ];
  const open = (done: (fields: string[]) => Promise<void>, list = differences): HTMLElement =>
    onPage(new CompareView({ say, differences: list, name: '', done, text: (f, v) => (f === 'year' ? `y${v}` : String(v)) }).element);
  const tap = (view: HTMLElement, act: string): void => view.querySelector<HTMLElement>(`[data-act=${act}]`)?.click();
  it('selects the fields that the user did not type', async () => {
    const done = vi.fn(async () => undefined);
    const view = open(done);
    expect(view.querySelectorAll('[onerror]')).toHaveLength(0);
    expect(view.textContent).toContain('You typed this');
    expect(view.textContent).toContain('New, read on this phone');
    expect(view.textContent).toContain('Empty');
    expect(view.textContent).toContain('y0');
    tap(view, 'use');
    await tick();
    const year = view.querySelector('[name=year]') as HTMLInputElement;
    year.click();
    expect(view.querySelector('[data-act=use]')?.textContent).toBe('Use 2 fields');
    tap(view, 'use');
    await tick();
    tap(view, 'keep');
    expect(done.mock.calls).toEqual([[['title']], [['title', 'year']], [[]]]);
  });
  it.each([[true, true, 2], [true, false, 0], [false, false, 0]])('takes the kind and its label together (%s, %s)', (kind, label, n) => {
    const pair = (field: string, selected: boolean): Difference => ({ field, old: '', new: 'x', by_hand: !selected, selected });
    const view = open(vi.fn(), [pair('kind', kind), pair('label', label), pair('year', false)]);
    const box = (name: string): HTMLInputElement => view.querySelector(`[name=${name}]`) as HTMLInputElement;
    const on = (): boolean[] => ['kind', 'label', 'year'].map((name) => box(name).checked);
    expect(on()).toEqual([n > 0, n > 0, false]);
    box('label').click();
    expect(on()).toEqual([!n, !n, false]);
    box('kind').click();
    expect(on()).toEqual([n > 0, n > 0, false]);
    box('year').click();
    expect(on()).toEqual([n > 0, n > 0, true]);
    // A kind with no label, such as movie, goes alone.
    const alone = open(vi.fn(), [pair('kind', true)]);
    expect((alone.querySelector('[name=kind]') as HTMLInputElement).checked).toBe(true);
  });
  it('sends nothing with no field, and shows an error', async () => {
    const done = vi.fn(async () => Promise.reject(new Error('')));
    const view = open(done);
    tap(view, 'use');
    tap(view, 'use');
    await tick();
    expect(done).toHaveBeenCalledTimes(1);
    expect(view.querySelector('.hks-say')?.textContent).toBe('Not saved. Is Home Assistant connected?');
    (view.querySelector('[name=title]') as HTMLInputElement).click();
    expect(view.querySelector<HTMLButtonElement>('[data-act=use]')?.disabled).toBe(true);
    expect(open(done, []).querySelector('[data-act=use]')).toBeNull();
  });
});

describe('ScanSettings', () => {
  const state: ScanSettingsState = {
    setting: 'ai', picked: 'ai_task.gone', entities: [{ id: 'ai_task.a', name: BAD }], reader: PHONE, photos: { count: 2, bytes: 420000 }, on_phone: 1,
  };
  const make = (more: Partial<ScanSettingsHost> = {}, change: Partial<ScanSettingsState> = {}): { element: HTMLElement; host: ScanSettingsHost } => {
    const host: ScanSettingsHost = { say, set: vi.fn(async () => undefined), deletePhotos: vi.fn(async () => undefined), readAgain: vi.fn(), confirm: vi.fn(async () => true), ...more };
    return { host, element: new ScanSettings(host, { ...state, ...change }, 'en').element };
  };
  const tap = (element: HTMLElement, query: string): void => element.querySelector<HTMLElement>(query)?.click();
  it('shows the reader with the reason, the photos and the chosen AI', () => {
    const { element } = make();
    expect(element.textContent).toContain('Used now: this phone. The chosen AI is no longer in Home Assistant.');
    expect(element.textContent).toContain('2 photos, 0.4 MB');
    expect(make({}, { photos: { count: 1, bytes: 9_000 } }).element.textContent).toContain('1 photo, 0.1 MB');
    expect(element.textContent).toContain('1 item was read on this phone.');
    expect(element.querySelector('select')?.value).toBe('ai_task.gone');
    expect(element.querySelectorAll('[onerror]')).toHaveLength(0);
    expect(make({}, { setting: 'automatic' }).element.querySelector('select')).toBeNull();
    expect(make({}, { photos: { count: 0, bytes: 0 } }).element.querySelector('[data-act=delete]')).toBeNull();
    expect([usedNow(say, AI), usedNow(say, { ...PHONE, why: '' })]).toEqual(['Used now: Gemma', 'Used now: this phone.']);
  });
  it('sends each change, and asks before it deletes', async () => {
    const { element, host } = make();
    tap(element, '[data-value=phone]');
    const select = element.querySelector('select') as HTMLSelectElement;
    select.value = '';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    tap(element, '[data-act=choose-items]');
    tap(element, '[data-act=delete]');
    await tick();
    expect(host.set).toHaveBeenNthCalledWith(1, { setting: 'phone' });
    expect(host.set).toHaveBeenNthCalledWith(2, { picked: '' });
    expect(host.readAgain).toHaveBeenCalledOnce();
    expect(host.confirm).toHaveBeenCalledWith('Delete all scan photos?', 'This deletes 2 photos for good. The items stay.');
    expect(host.deletePhotos).toHaveBeenCalledOnce();
    const no = make({ confirm: async () => false });
    tap(no.element, '[data-act=delete]');
    await tick();
    expect(no.host.deletePhotos).not.toHaveBeenCalled();
  });
  it('shows an error and the old value', async () => {
    const { element } = make({ set: async () => Promise.reject(new Error('Not allowed')) });
    tap(element, '[data-value=phone]');
    await tick();
    expect(element.querySelector('.hks-say')?.textContent).toBe('Not allowed');
    expect(element.querySelector('[aria-checked=true]')?.textContent).toBe('AI');
  });
  it('says how many requests go to which AI', () => {
    expect(readAgainQuestion(say, 38, AI).body).toContain('38 requests to Gemma');
    expect(readAgainQuestion(say, 1, PHONE).body).toContain('1 item');
  });
});
