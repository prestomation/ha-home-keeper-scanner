import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OcrResult } from '../src/ocr';
import type { TextReader } from '../src/screen/eye';
import { ScanScreen } from '../src/screen/screen';
import { START_MS, type StartReader } from '../src/screen/start';
import { texts } from '../src/screen/text';
import type { ScanCommand, ScanHost, ScanReader, ScanRow, ScanState } from '../src/screen/types';

const AI: ScanReader = { ai: true, name: 'Gemma', pictures: true, problem: '', why: '' };
const PHONE: ScanReader = { ai: false, name: '', pictures: false, problem: '', why: '' };
const row = (id: string, more: Partial<ScanRow> = {}): ScanRow => ({
  id, state: 'ready', note: '', photos: [{ file: `${id}.jpg`, side: 'spine' }], fields: { title: `Title ${id}` }, certainty: 0.9,
  by: 'ai', reader_name: 'Gemma', other_home: '', item_id: null, request_id: null, passed: null, left: null, hold: 0, later: 0, ...more,
});
const state = (more: Partial<ScanState> = {}): ScanState => ({ place: 'Shelf 2', reader: AI, rows: [], added: [], auto: true, ...more });
const OCR: OcrResult = { lines: [{ text: 'HEAT', conf: 0.99, x: 100, y: 100, w: 300, h: 40 }], ms: 1, found: 1, items: [{ x: 0, y: 0, w: 250, h: 500 }, { x: 250, y: 0, w: 250, h: 500 }], picked: 0 };

let screen: ScanScreen;
let sent: ScanCommand[];
let fail: Error | null;
let host: ScanHost;
let reader: { read: ReturnType<typeof vi.fn<TextReader['read']>>; close: ReturnType<typeof vi.fn<() => void>> };
let gum: ReturnType<typeof vi.fn>;
let ids: number;

const settle = async (ms = 0): Promise<void> => void (await vi.advanceTimersByTimeAsync(ms));
const $ = (query: string): HTMLElement => {
  const found = screen.element.querySelector<HTMLElement>(query);
  if (!found) throw new Error(`No ${query}`);
  return found;
};
const has = (query: string): boolean => !!screen.element.querySelector(query);
const text = (): string => screen.element.textContent ?? '';
const tap = async (act: string, more = ''): Promise<void> => {
  $(`[data-act="${act}"]${more}`).click();
  await settle();
};
const open = async (first: ScanState, parts: ConstructorParameters<typeof ScanScreen>[2] = {}): Promise<void> => {
  screen = new ScanScreen(host, first, { startReader: async () => reader, canRead: () => true, newId: () => `n${++ids}`, ...parts });
  document.body.append(screen.element);
  await screen.open();
};

beforeEach(() => {
  vi.useFakeTimers();
  sent = [];
  fail = null;
  ids = 0;
  reader = { read: vi.fn(async () => OCR), close: vi.fn<() => void>() };
  host = {
    say: texts(), send: async (command) => {
      if (fail) throw fail;
      sent.push(command);
    },
    photo: async (file) => `/photos/${file}`, confirm: vi.fn(async () => true), back: vi.fn(), done: vi.fn(), compare: vi.fn(),
  };
  const track = Object.assign(new EventTarget(), { readyState: 'live', stop: vi.fn(), getCapabilities: () => ({ torch: true }), applyConstraints: vi.fn(async () => undefined) });
  gum = vi.fn(async () => ({ getVideoTracks: () => [track], getTracks: () => [track] }));
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: gum } });
  vi.stubGlobal('createImageBitmap', async (_: unknown, x = 0, y = 0, width = 500, height = 500) => ({ x, y, width, height, close: () => undefined }));
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, blob: async () => new Blob() })));
  URL.createObjectURL = vi.fn(() => 'blob:x');
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  const video = { paused: false, readyState: 4, videoWidth: 500, videoHeight: 500, srcObject: null };
  for (const [name, value] of Object.entries(video)) Object.defineProperty(HTMLVideoElement.prototype, name, { value, writable: true, configurable: true });
  let time = 0;
  Object.defineProperty(HTMLVideoElement.prototype, 'currentTime', { get: () => ++time, configurable: true });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: () => undefined } as never);
  HTMLCanvasElement.prototype.toBlob = (done) => done(new Blob(['x']));
});
afterEach(() => {
  screen.close();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('the reader', () => {
  it('is shown before the first picture', async () => {
    let ready: (r: TextReader) => void = () => undefined;
    void open(state(), { startReader: () => new Promise((done) => (ready = done)) });
    await settle();
    expect(text()).toContain('Reading with AI: GemmaEach photo goes to this AI.');
    expect(text()).toContain('The first time needs about 9 MB');
    screen.update(state({ reader: { ...AI, pictures: false } }));
    expect(text()).toContain('The text that this phone reads goes to this AI.');
    // The button waits for the text reader, if something needs the text.
    expect($('.hks-take').hasAttribute('aria-disabled')).toBe(true);
    screen.update(state({ reader: PHONE }));
    expect(text()).toContain('Reading on this phoneNo photo goes to an AI.');
    ready(reader);
    await settle();
    expect($('.hks-take').hasAttribute('aria-disabled')).toBe(false);
  });
  it('takes no picture with a problem, until the user chooses the phone', async () => {
    await open(state({ reader: { ...PHONE, problem: 'ai_gone' } }));
    await settle(3000);
    expect($('.hks-take').hasAttribute('aria-disabled')).toBe(true);
    expect(text()).toContain('The chosen AI is no longer in Home Assistant.');
    expect(reader.read).not.toHaveBeenCalled();
    await tap('use-phone');
    expect(sent).toEqual([{ do: 'use_phone' }]);
    screen.update(state({ reader: PHONE }));
    await settle(1000);
    expect(sent[1]).toMatchObject({ do: 'add' });
  });
  it('is not needed for a photo', async () => {
    await open(state(), { canRead: () => false });
    expect(text()).toContain('This browser cannot read text.');
    await tap('take');
    expect(sent).toMatchObject([{ do: 'add', auto: false, side: 'spine', text: '', titles: [] }]);
  });
  it('is closed if it came after the scan was closed', async () => {
    let ready: (r: TextReader) => void = () => undefined;
    void open(state(), { startReader: () => new Promise((done) => (ready = done)) });
    await settle();
    screen.close();
    ready(reader);
    await settle();
    expect(reader.close).toHaveBeenCalledOnce();
  });
});

describe('a picture', () => {
  it('is taken by itself 1 time for an item', async () => {
    await open(state());
    await settle(10000);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ do: 'add', id: 'n1', auto: true, side: 'spine', titles: ['HEAT'] });
    expect(text()).toContain('Picture taken: HEAT');
  });
  it('is not taken by itself after the user turned it off', async () => {
    await open(state());
    await tap('auto');
    expect(sent).toEqual([{ do: 'auto', on: false }]);
    expect($('[data-act=auto]').getAttribute('aria-checked')).toBe('false');
    await settle(5000);
    expect(sent).toHaveLength(1);
    fail = new Error('');
    await tap('auto');
    expect($('[data-act=auto]').getAttribute('aria-checked')).toBe('false');
  });
  it('stays on the page if it was not saved, and goes again with the same id', async () => {
    await open(state({ auto: false }));
    fail = new Error('');
    await tap('take');
    expect(text()).toContain('Not saved. Is Home Assistant connected?');
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();
    fail = null;
    await tap('send-local');
    expect(sent).toMatchObject([{ do: 'add', id: 'n1' }]);
    expect(has('[data-row=n1]')).toBe(false);
    expect(URL.revokeObjectURL).toHaveBeenCalledOnce();
  });
  it('goes away from the page when the companion has it, and the user can drop it', async () => {
    await open(state({ auto: false }));
    fail = new Error('No');
    await tap('take');
    await tap('take');
    screen.update(state({ auto: false, rows: [row('n1')] }));
    expect(screen.element.querySelectorAll('.hks-list > li')).toHaveLength(2);
    await tap('leave');
    expect(host.confirm).toHaveBeenLastCalledWith('Leave the scan?', '1 scan is not saved and will be lost.');
    await tap('drop-local');
    expect(screen.element.querySelectorAll('.hks-list > li')).toHaveLength(1);
  });
  it('is for the spine that the user tapped', async () => {
    await open(state({ auto: false }));
    await settle(400);
    const spines = $('.hks-spines');
    expect([...spines.children].map((s) => s.getAttribute('aria-pressed'))).toEqual(['true', 'false']);
    vi.spyOn(spines, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 100, height: 100 } as DOMRect);
    spines.children[1].dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1, clientX: 80, clientY: 50 }));
    await settle(400);
    expect(reader.read.mock.lastCall?.[1]?.focus).toEqual({ x: 0.8, y: 0.5 });
    // With the keyboard, it is the middle of the spine.
    vi.spyOn(spines.children[0], 'getBoundingClientRect').mockReturnValue({ left: 10, top: 0, width: 20, height: 100 } as DOMRect);
    (spines.children[0] as HTMLElement).click();
    await settle(400);
    expect(reader.read.mock.lastCall?.[1]?.focus).toEqual({ x: 0.2, y: 0.5 });
  });
  it('of the back goes to its row, and then the side is the same as before', async () => {
    await open(state({ auto: false, rows: [row('a', { state: 'failed' })] }));
    await tap('side', '[data-value=cover]');
    await tap('back-side');
    expect(text()).toContain('Show the back of “Title a”');
    expect(sent).toEqual([{ do: 'wait_for_back', id: 'a', on: true }]);
    fail = new Error('No');
    await tap('take');
    // The photo is not lost: it stays in the list until it is saved.
    expect($('[aria-checked=true][data-act=side]').dataset.value).toBe('cover');
    expect(text()).toContain('Back of “Title a”');
    await tap('leave');
    expect(host.confirm).toHaveBeenLastCalledWith('Leave the scan?', expect.any(String));
    fail = null;
    await tap('send-local');
    expect(sent[1]).toMatchObject({ do: 'add_photo', id: 'a', photo_id: 'n1', side: 'back' });
    expect(text()).not.toContain('Back of');
    await tap('back-side');
    await tap('back-cancel');
    expect(has('[data-act=side]')).toBe(true);
    expect(sent.slice(2)).toEqual([true, false].map((on) => ({ do: 'wait_for_back', id: 'a', on })));
  });
});

describe('the side', () => {
  it('goes to the camera, so that no spine is taken while the user shows a back', async () => {
    await open(state({ rows: [row('a', { state: 'failed' })] }));
    await tap('back-side');
    await settle(3000);
    expect(sent.map((c) => c.do)).toEqual(['wait_for_back']);
    await tap('back-cancel');
    await tap('side', '[data-value=cover]');
    await settle(3000);
    expect(sent.slice(2)).toMatchObject([{ do: 'add', side: 'cover' }]);
  });
  it('is the back also from the summary, and the camera comes back', async () => {
    await open(state({ rows: [row('a', { state: 'failed' })] }));
    await tap('summary');
    await tap('back-side');
    expect(screen.element.dataset.view).toBe('camera');
    expect(has('[data-act=back-cancel]')).toBe(true);
  });
});

describe('the back', () => {
  it('ends when its row is gone', async () => {
    await open(state({ rows: [row('a', { state: 'failed' })] }));
    await tap('back-side');
    screen.update(state());
    expect([has('[data-act=back-cancel]'), has('[data-act=side]'), sent.length]).toEqual([false, true, 1]);
  });
});

describe('a row', () => {
  it('sends 1 command for each tap', async () => {
    const choices = [{ id: 'c1', title: 'A', sub: '' }, { id: 'c2', title: 'B', sub: '' }];
    await open(state({ auto: false, rows: [row('a', { choices, later: 1 }), row('b', { state: 'failed' }), row('c', { state: 'reading', request_id: 'q' }), row('d', { state: 'waiting', hold: 5 }), row('e', { item_id: 'i' })] }));
    for (const [act, id] of [['confirm', 'a'], ['choose', 'a'], ['newest', 'a'], ['again', 'b'], ['stop', 'c'], ['undo', 'd'], ['remove', 'b'], ['compare', 'e']]) await tap(act, `[data-id=${id}]`);
    expect(sent).toEqual([
      { do: 'confirm', id: 'a', choice: 'c1' }, { do: 'confirm', id: 'a', choice: 'c2' }, { do: 'show_newest', id: 'a' }, { do: 'try_again', id: 'b' },
      { do: 'stop', id: 'c', request_id: 'q' }, { do: 'remove', id: 'd' }, { do: 'remove', id: 'b' },
    ]);
    expect(host.confirm).toHaveBeenCalledOnce();
    expect(host.compare).toHaveBeenCalledWith('e');
  });
  it('is not removed if the user says no, and a double tap counts 1 time', async () => {
    host.confirm = async () => false;
    await open(state({ auto: false, rows: [row('a')] }));
    await tap('remove');
    expect(sent).toEqual([]);
    const button = $('[data-act=confirm]');
    button.click();
    button.click();
    await settle();
    expect(sent).toEqual([{ do: 'confirm', id: 'a', choice: null }]);
  });
  it('can get a typed title, which stays if it was not saved', async () => {
    await open(state({ auto: false, rows: [row('a')] }));
    await tap('type');
    const input = $('[data-row=a] input') as HTMLInputElement;
    expect([input.value, document.activeElement]).toEqual(['Title a', input]);
    input.value = ' Heat 2 ';
    fail = new Error('No');
    const submit = async (query: string): Promise<void> => {
      $(query).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await settle();
    };
    await submit('[data-row=a] form');
    expect(($('[data-row=a] input') as HTMLInputElement).value).toBe(' Heat 2 ');
    fail = null;
    await submit('[data-row=a] form');
    expect(sent).toEqual([{ do: 'set_title', id: 'a', title: 'Heat 2' }]);
    await tap('type-new');
    await submit('.hks-manual form');
    expect(sent).toHaveLength(1);
    ($('.hks-manual input') as HTMLInputElement).value = 'Alien';
    await submit('.hks-manual form');
    expect(sent[1]).toEqual({ do: 'add_title', id: 'n1', title: 'Alien' });
    expect(has('.hks-manual form')).toBe(false);
  });
  it('can be read on the phone, 1 row at a time', async () => {
    await open(state({ auto: false, rows: [row('a', { state: 'waiting' }), row('b', { state: 'waiting' })] }));
    await settle(300);
    $('[data-act=phone][data-id=a]').click();
    $('[data-act=phone][data-id=b]').click();
    await settle();
    expect(sent).toEqual(['a', 'b'].map((id) => ({ do: 'phone_result', id, texts: { spine: 'HEAT' }, titles: ['HEAT'] })));
    vi.mocked(fetch).mockResolvedValueOnce({ ok: false, status: 404 } as Response);
    await tap('phone', '[data-id=a]');
    expect(text()).toContain('The photo could not be read.');
    expect(sent).toHaveLength(2);
  });
  it('has no buttons until the result of the phone is saved', async () => {
    let end: () => void = () => undefined;
    const slow = vi.fn(async (command: ScanCommand) => {
      sent.push(command);
      if (command.do === 'phone_result' && command.id === 'a') await new Promise<void>((done) => (end = done));
    });
    host.send = slow;
    await open(state({ auto: false, rows: [row('a', { state: 'failed' }), row('b', { state: 'failed' })] }));
    await tap('phone', '[data-id=a]');
    expect(sent).toMatchObject([{ do: 'phone_result', id: 'a' }]);
    expect([has('[data-act=again][data-id=a]'), has('[data-act=phone][data-id=a]')]).toEqual([false, false]);
    // The phone can read the next row in this time.
    await tap('phone', '[data-id=b]');
    expect(sent).toHaveLength(2);
    end();
    await settle(1000);
    expect(has('[data-act=again][data-id=a]')).toBe(true);
  });
  it('gets the result of the phone also if another command is on its way', async () => {
    let read: (r: OcrResult) => void = () => undefined;
    host.send = (command) => {
      sent.push(command);
      return command.do === 'remove' ? new Promise(() => undefined) : Promise.resolve();
    };
    await open(state({ auto: false, rows: [row('a', { state: 'failed' })] }));
    reader.read.mockImplementationOnce(() => new Promise((done) => (read = done)));
    await tap('phone');
    await tap('remove');
    read(OCR);
    await settle();
    expect(sent.map((c) => c.do)).toEqual(['remove', 'phone_result']);
  });
  it('keeps the focus while the time changes', async () => {
    await open(state({ auto: false, rows: [row('a', { state: 'reading', passed: 5 })] }));
    const stop = $('[data-act=stop]');
    stop.focus();
    await settle(3000);
    expect([text().includes('Reading for 8 s.'), document.activeElement === stop]).toEqual([true, true]);
  });
  it('shows the stored photo', async () => {
    await open(state({ rows: [row('a')] }));
    await settle();
    expect($('[data-row=a] img').getAttribute('src')).toBe('/photos/a.jpg');
  });
});

describe('the camera', () => {
  it('says what is wrong, and can start again', async () => {
    gum.mockRejectedValueOnce(Object.assign(new Error(), { name: 'NotReadableError' }));
    await open(state());
    expect(text()).toContain('Another app uses the camera.');
    expect($('.hks-take').hasAttribute('aria-disabled')).toBe(true);
    await tap('restart');
    expect(text()).not.toContain('Another app');
    expect($('.hks-take').hasAttribute('aria-disabled')).toBe(false);
    await tap('light');
    expect($('[data-act=light]').getAttribute('aria-pressed')).toBe('true');
  });
  it('is off after the scan is closed', async () => {
    await open(state());
    const stream = await (gum.mock.results[0].value as Promise<MediaStream>);
    screen.close();
    expect(stream.getTracks()[0].stop).toHaveBeenCalled();
    expect(reader.close).toHaveBeenCalled();
    await settle(3000);
    expect(sent).toEqual([]);
  });
});

describe('a change during an action', () => {
  it('does not turn the automatic picture on again', async () => {
    await open(state());
    let saved = (): void => undefined;
    const send = host.send;
    host.send = (c) => (c.do === 'auto' ? new Promise((done) => (saved = done)) : send(c));
    await tap('auto');
    screen.update(state({ rows: [row('a')] }));
    await settle(3000);
    expect([$('[data-act=auto]').getAttribute('aria-checked'), sent]).toEqual(['false', []]);
    saved();
    await settle();
    expect($('[data-act=auto]').getAttribute('aria-checked')).toBe('false');
  });
  it('can remove a row before the command that added it ends', async () => {
    await open(state({ auto: false }));
    const send = host.send;
    host.send = async (c) => {
      await send(c);
      if (c.do === 'add') await new Promise(() => undefined);
    };
    await tap('take');
    screen.update(state({ auto: false, rows: [row('n1', { state: 'waiting', hold: 5 })] }));
    await tap('undo');
    expect(sent.map((c) => c.do)).toEqual(['add', 'remove']);
  });
  it('keeps a picture on the page if the reader changed while it was taken', async () => {
    await open(state({ auto: false }));
    let answer: (r: OcrResult) => void = () => undefined;
    reader.read.mockImplementation(() => new Promise((done) => (answer = done)));
    $('[data-act=take]').click();
    await settle();
    screen.update(state({ auto: false, reader: { ...AI, name: 'Cloud' } }));
    answer(OCR);
    await settle();
    expect(sent).toEqual([]);
    expect(text()).toContain('The reader changed.');
    reader.read.mockResolvedValue(OCR);
    await tap('send-local');
    expect(sent).toMatchObject([{ do: 'add' }]);
  });
});

describe('the text reader', () => {
  it('starts 1 time for 2 taps', async () => {
    let ready: (r: TextReader) => void = () => undefined;
    const startReader = vi.fn<StartReader>(() => new Promise((done) => (ready = done)));
    startReader.mockRejectedValueOnce(new Error(''));
    await open(state({ auto: false }), { startReader });
    const again = $('[data-act=start-reader]');
    again.click();
    await settle();
    expect(has('[data-act=start-reader]')).toBe(false);
    again.click();
    await settle();
    expect(startReader).toHaveBeenCalledTimes(2);
    ready(reader);
    await settle();
    expect(text()).toContain('Tap the button for each item.');
  });
  it('starts again 1 time by itself, and then with a tap', async () => {
    const startReader = vi.fn(async () => reader);
    await open(state({ auto: false }), { startReader });
    reader.read.mockRejectedValue(new Error('gone'));
    await tap('take');
    expect([startReader.mock.calls.length, text().includes('stopped')]).toEqual([2, false]);
    await tap('take');
    expect([startReader.mock.calls.length, text().includes('The text reader stopped.')]).toEqual([2, true]);
    reader.read.mockResolvedValue(OCR);
    await tap('start-reader');
    expect([startReader.mock.calls.length, text().includes('The text reader stopped.')]).toEqual([3, false]);
  });
  it('does not hold the other rows if it never answers', async () => {
    await open(state({ auto: false, rows: [row('a', { state: 'failed' }), row('b', { state: 'failed' })] }));
    await tap('summary');
    reader.read.mockImplementationOnce(() => new Promise(() => undefined));
    await tap('phone', '[data-id=a]');
    await tap('phone', '[data-id=b]');
    await settle(21000);
    expect(sent).toMatchObject([{ do: 'phone_result', id: 'b' }]);
    expect(text()).not.toContain('This phone reads the photo');
  });
});

describe('the frame', () => {
  it('is there for a spine with no text, at the place of the tap', async () => {
    await open(state(), { canRead: () => false });
    const guide = $('.hks-guide');
    expect([guide.hidden, guide.style.left]).toEqual([false, '42.64%']);
    vi.spyOn($('.hks-spines'), 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 100, height: 100 } as DOMRect);
    $('.hks-spines').dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1, clientX: 20, clientY: 50 }));
    expect(guide.style.left).toBe('12.64%');
  });
  it('goes away when the spines have their own', async () => {
    await open(state({ auto: false }));
    await settle(400);
    expect($('.hks-guide').hidden).toBe(true);
  });
});

describe('the focus', () => {
  const now = (): string => {
    const { dataset, tagName } = document.activeElement as HTMLElement;
    return dataset.act ?? dataset.row ?? tagName;
  };
  const press = async (query: string): Promise<string> => {
    $(query).focus();
    $(query).click();
    await settle();
    return now();
  };
  it('stays near the action', async () => {
    await open(state({ auto: false, rows: [row('a'), row('b', { state: 'waiting', hold: 2 })] }));
    expect(await press('[data-act=take]')).toBe('take');
    $('[data-act=undo]').focus();
    await settle(3000);
    expect(now()).toBe('b');
    await tap('type-new');
    expect(await press('[data-act=type-cancel]')).toBe('type-new');
    $('[data-row=a] [data-act=confirm]').focus();
    screen.update(state({ auto: false, rows: [row('b')] }));
    expect(now()).toBe('b');
    expect(await press('[data-act=summary]')).toBe('SPAN');
  });
});

describe('small things', () => {
  it('removes an old error, turns the light off and loads a photo again', async () => {
    let good = false;
    host.photo = async (file) => (good ? `/p/${file}` : Promise.reject(new Error('')));
    await open(state({ auto: false, rows: [row('a')] }));
    fail = new Error('');
    await tap('confirm');
    expect($('.hks-say').textContent).toContain('Not saved');
    fail = null;
    await tap('confirm');
    expect($('.hks-say').textContent).toBe('');
    await tap('light');
    good = true;
    screen.update(state({ auto: false, rows: [row('a')] }));
    await settle();
    expect($('[data-row=a] img').getAttribute('src')).toBe('/p/a.jpg');
  });
});

describe('the report', () => {
  it('has the state of the camera and the reader, and only if the companion asks', async () => {
    const copied = vi.fn(async () => undefined);
    Object.assign(navigator, { clipboard: { writeText: copied } });
    await open(state());
    expect($('.hks-report').hidden).toBe(true);
    screen.close();
    host.debug = true;
    await open(state());
    await settle(1000);
    expect($('.hks-debug').textContent).toContain('reader: ready');
    await tap('copy-debug');
    expect(copied).toHaveBeenCalledWith(expect.stringContaining('getUserMedia ok'));
  });
});

describe('the summary', () => {
  it('has a filter, and the camera takes nothing there', async () => {
    const added = [{ id: 'x', title: 'Alien', sub: '', file: '', by: 'phone' as const, reader_name: '', certainty: 0.4 }];
    await open(state({ rows: [row('a')], added }));
    await tap('summary');
    expect(text()).toContain('1added1to confirm');
    await settle(5000);
    expect(sent).toEqual([]);
    await tap('filter', '[data-value=phone]');
    expect([...screen.element.querySelectorAll('.hks-list b')].map((b) => b.textContent)).toEqual(['Alien']);
    screen.update(state({ rows: [row('a')] }));
    expect(text()).toContain('Nothing here.');
    await tap('more', '.hks-btn');
    expect(screen.element.dataset.view).toBe('camera');
    await tap('summary');
    await tap('finish');
    expect(host.done).toHaveBeenCalledOnce();
    expect(host.confirm).not.toHaveBeenCalled();
  });
});

describe('an automatic picture', () => {
  /** Let the camera wait in its second reading, which makes the picture. */
  const inTheMiddle = async (first: ScanState = state()): Promise<() => Promise<void>> => {
    let answer: (r: OcrResult) => void = () => undefined;
    reader.read.mockResolvedValueOnce(OCR).mockImplementationOnce(() => new Promise((done) => (answer = done)));
    await open(first);
    await settle(400);
    expect(reader.read).toHaveBeenCalledTimes(2);
    reader.read.mockImplementation(() => new Promise(() => undefined));
    return async () => {
      answer(OCR);
      await settle();
    };
  };
  it('comes from the second reading', async () => {
    await (await inTheMiddle())();
    expect(sent).toMatchObject([{ do: 'add' }]);
  });
  it('does not go to a reader that was not on the screen', async () => {
    const answer = await inTheMiddle(state({ reader: PHONE }));
    screen.update(state());
    await answer();
    expect(sent).toEqual([]);
  });
  it.each([
    ['the user types a title', () => $('[data-act=type-new]').click()],
    ['the user types the title of a row', () => $('[data-act=type]').click()],
    ['the companion shows something else', () => screen.pause(true)],
    ['the screen is not on the page', () => screen.element.remove()],
    ['the user cannot see the camera', () => Object.assign($('.hks-cam'), { checkVisibility: () => false })],
    ['the scan is closed', () => screen.close()],
  ])('does not come while %s', async (_, act) => {
    const answer = await inTheMiddle(state({ rows: [row('a')] }));
    act();
    await answer();
    reader.read.mockResolvedValue(OCR);
    await settle(3000);
    expect(sent).toEqual([]);
  });
  it('does not come behind a question, and comes after it', async () => {
    let decide: (yes: boolean) => void = () => undefined;
    host.confirm = () => new Promise((done) => (decide = done));
    await open(state({ rows: [row('a')] }));
    $('[data-act=remove]').click();
    await settle(3000);
    expect(sent).toEqual([]);
    decide(false);
    await settle(3000);
    expect(sent).toMatchObject([{ do: 'add' }]);
  });
  it('comes again after a pause', async () => {
    await open(state());
    screen.pause(true);
    await settle(3000);
    expect(sent).toEqual([]);
    screen.pause(false);
    await settle(3000);
    expect(sent).toMatchObject([{ do: 'add' }]);
  });
});

describe('a slow picture', () => {
  let answer: (r: OcrResult) => void;
  const start = async (first: ScanState): Promise<void> => {
    await open(first);
    reader.read.mockImplementation(() => new Promise((done) => (answer = done)));
  };
  it('of a back that the user cancelled is not used', async () => {
    await start(state({ auto: false, rows: [row('a', { state: 'failed' })] }));
    await tap('back-side');
    await tap('take');
    await tap('back-cancel');
    answer(OCR);
    await settle();
    expect(sent.map((c) => c.do)).toEqual(['wait_for_back', 'wait_for_back']);
    expect(screen.element.querySelectorAll('.hks-list > li')).toHaveLength(1);
  });
  it.each([
    ['taps Done', async () => tap('summary'), 'a'],
    ['starts the back of another row', async () => tap('back-side', '[data-id=b]'), 'b'],
  ])('of a back is kept if the user %s', async (_, act, next) => {
    await start(state({ auto: false, rows: [row('a', { state: 'failed' }), row('b', { state: 'failed' })] }));
    await tap('back-side', '[data-id=a]');
    await tap('take');
    await act();
    answer(OCR);
    await settle();
    expect(sent.at(-1)).toMatchObject({ do: 'add_photo', id: 'a', side: 'back' });
    expect(has('[data-act=back-cancel]')).toBe(next === 'b');
  });
  it('of a back says that its row is gone', async () => {
    await start(state({ auto: false, rows: [row('a', { state: 'failed' })] }));
    await tap('back-side');
    await tap('take');
    screen.update(state({ auto: false }));
    vi.mocked(URL.revokeObjectURL).mockClear();
    answer(OCR);
    await settle();
    expect(sent).toHaveLength(1);
    expect($('.hks-say').textContent).toContain('This item is no longer in the list');
    expect(URL.revokeObjectURL).toHaveBeenCalledOnce();
  });
  it('goes only to the reader that the user saw', async () => {
    await start(state({ auto: false, reader: { ...AI, pictures: false } }));
    await tap('take');
    screen.update(state({ auto: false }));
    answer(OCR);
    await settle();
    expect(sent).toEqual([]);
    expect(text()).toContain('The reader changed.');
  });
  it('counts for the companion that wants to close', async () => {
    await start(state({ auto: false }));
    expect(screen.unsaved).toBe(0);
    await tap('take');
    expect(screen.unsaved).toBe(1);
    fail = new Error('');
    answer(OCR);
    await settle();
    expect(screen.unsaved).toBe(1);
    fail = null;
    await tap('send-local');
    expect(screen.unsaved).toBe(0);
  });
  it('is not lost with no question', async () => {
    host.confirm = vi.fn(async () => false);
    await start(state({ auto: false }));
    await tap('take');
    await tap('leave');
    expect(host.confirm).toHaveBeenLastCalledWith('Leave the scan?', '1 scan is not saved and will be lost.');
    expect(host.back).not.toHaveBeenCalled();
    answer(OCR);
    await settle();
    await tap('leave');
    expect(host.back).toHaveBeenCalledOnce();
  });
  it('is not sent after the scan is closed', async () => {
    await start(state({ auto: false }));
    await tap('take');
    screen.close();
    answer(OCR);
    await settle();
    expect(sent).toEqual([]);
  });
  it('says at the top of the list that the reader changed', async () => {
    await start(state({ auto: false, rows: [row('a'), row('b')] }));
    await tap('take');
    screen.update(state({ auto: false, reader: PHONE, rows: [row('a'), row('b')] }));
    answer(OCR);
    await settle();
    expect([...screen.element.querySelectorAll<HTMLElement>('.hks-list > li')].map((li) => li.dataset.row)).toEqual(['n1', 'b', 'a']);
    expect($('.hks-say').textContent).toContain('The reader changed.');
  });
});

describe('an unsaved scan', () => {
  it.each(['leave', 'finish', 'drop-local'])('stays if the user says no to "%s"', async (act) => {
    host.confirm = vi.fn(async () => false);
    await open(state({ auto: false }));
    fail = new Error('No');
    await tap('take');
    if (act === 'finish') await tap('summary');
    await tap(act);
    expect(host.confirm).toHaveBeenCalledOnce();
    expect([host.back, host.done].map((f) => vi.mocked(f).mock.calls.length)).toEqual([0, 0]);
    expect(has('[data-row=n1]')).toBe(true);
  });
});

it('the field of a row that is gone does not hold the camera', async () => {
  await open(state({ rows: [row('a')] }));
  await tap('type');
  screen.update(state());
  await settle(3000);
  expect(sent).toMatchObject([{ do: 'add' }]);
});

describe('a double tap', () => {
  it('reads a row on the phone 1 time, and sends nothing after the scan is closed', async () => {
    await open(state({ auto: false, rows: [row('a', { state: 'failed' }), row('b', { state: 'failed' })] }));
    await tap('summary');
    const phone = $('[data-act=phone][data-id=a]');
    phone.click();
    phone.click();
    await settle();
    expect(sent.map((c) => c.do)).toEqual(['phone_result']);
    let answer: (r: OcrResult) => void = () => undefined;
    reader.read.mockImplementation(() => new Promise((done) => (answer = done)));
    await tap('phone', '[data-id=b]');
    screen.close();
    answer(OCR);
    await settle();
    expect(sent).toHaveLength(1);
  });
  it('on the switch counts 1 time', async () => {
    await open(state());
    let saved = (): void => undefined;
    host.send = (c) => new Promise((done) => {
      sent.push(c);
      saved = done;
    });
    await tap('auto');
    await tap('auto');
    expect(sent).toEqual([{ do: 'auto', on: false }]);
    expect($('[data-act=auto]').getAttribute('aria-checked')).toBe('false');
    saved();
  });
});

describe('a camera that stands still', () => {
  const paused = (value: boolean): void => void Object.defineProperty(HTMLVideoElement.prototype, 'paused', { value, writable: true, configurable: true });
  it('takes no picture', async () => {
    await open(state({ auto: false }));
    paused(true);
    await settle(1000);
    await tap('type-new');
    expect($('.hks-take').hasAttribute('aria-disabled')).toBe(true);
    expect(text()).toContain('camera stopped');
  });
  it('goes on when it opens', async () => {
    const play = vi.mocked(HTMLMediaElement.prototype.play);
    await open(state({ auto: false }));
    const before = play.mock.calls.length;
    screen.close();
    paused(true);
    play.mockClear();
    await open(state({ auto: false }));
    expect(play.mock.calls.length).toBe(before + 1);
  });
});

it('the summary ends the back', async () => {
  await open(state({ auto: false, rows: [row('a', { state: 'failed' })] }));
  await tap('back-side');
  await tap('summary');
  expect(sent).toEqual([true, false].map((on) => ({ do: 'wait_for_back', id: 'a', on })));
});

describe('a text reader that gives no answer', () => {
  it('stops after the limit, and the user can start it again', async () => {
    const stops: AbortSignal[] = [];
    void open(state(), { startReader: (stop) => new Promise(() => stops.push(stop)) });
    await settle(START_MS);
    expect([stops.length, stops[0].aborted, text().includes('The text reader stopped.')]).toEqual([1, true, true]);
    await tap('start-reader');
    expect(stops.map((stop) => stop.aborted)).toEqual([true, false]);
    screen.close();
    expect(stops[1].aborted).toBe(true);
  });
});

describe('a scan that the user left', () => {
  it('turns the camera off and takes nothing, and goes on after open', async () => {
    fail = new Error('no network');
    await open(state());
    await tap('take');
    expect(screen.unsaved).toBe(1);
    const [track] = (await gum.mock.results[0].value).getTracks();
    const reads = reader.read.mock.calls.length;
    screen.park();
    expect(track.stop).toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    await settle(5000);
    expect([reader.read.mock.calls.length, screen.unsaved, gum.mock.calls.length]).toEqual([reads, 1, 1]);
    document.body.append(screen.element);
    await screen.open();
    await settle(3000);
    expect([screen.unsaved, gum.mock.calls.length]).toEqual([1, 2]);
    expect(reader.read.mock.calls.length).toBeGreaterThan(reads);
  });
  it('has 1 clock after each open', async () => {
    await open(state({ auto: false }));
    const timers = vi.getTimerCount();
    await screen.open();
    expect(vi.getTimerCount()).toBe(timers);
  });
  it('takes no picture from a reading that ends after the user left', async () => {
    await open(state({ auto: false }));
    let ok: (r: OcrResult) => void = () => undefined;
    reader.read.mockImplementation(() => new Promise((done) => (ok = done)));
    screen.update(state());
    await settle(1000);
    const seen = $('.hks-chip').textContent;
    screen.park();
    ok({ ...OCR, lines: [{ ...OCR.lines[0], text: 'RONIN' }] });
    await settle(1000);
    expect($('.hks-chip').textContent).toBe(seen);
    expect(sent.filter((c) => c.do === 'add')).toEqual([]);
  });
  it('still waits after open, if the companion has something in front of it', async () => {
    await open(state());
    screen.pause(true);
    screen.park();
    reader.read.mockClear();
    await screen.open();
    await settle(3000);
    expect(reader.read).not.toHaveBeenCalled();
    screen.pause(false);
    await settle(3000);
    expect(reader.read).toHaveBeenCalled();
  });
});
