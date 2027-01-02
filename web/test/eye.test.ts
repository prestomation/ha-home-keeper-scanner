import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OcrResult } from '../src/ocr';
import { Eye, READ_MS, readPhotos, type EyeEvents, type TextReader } from '../src/screen/eye';

interface Bitmap { width: number; height: number; from: unknown; cut: number[]; close: ReturnType<typeof vi.fn> }
let bitmaps: Bitmap[];
const video = { videoWidth: 1000, videoHeight: 1000 } as HTMLVideoElement;
const line = (text: string): OcrResult['lines'][number] => ({ text, conf: 0.99, x: 100, y: 100, w: 300, h: 40 });
const result = (text: string, more: Partial<OcrResult> = {}): OcrResult => ({ lines: text ? [line(text)] : [], ms: 1, found: 1, items: [], picked: -1, ...more });
const reader = (read: TextReader['read']): { read: ReturnType<typeof vi.fn<TextReader['read']>>; close: ReturnType<typeof vi.fn<() => void>> } => ({ read: vi.fn(read), close: vi.fn<() => void>() });
const make = (text: TextReader | null): { eye: Eye; on: { [K in keyof EyeEvents]: ReturnType<typeof vi.fn> } } => {
  const on = { shot: vi.fn(), seen: vi.fn(), lost: vi.fn() };
  const eye = new Eye(() => ({ width: 400, height: 400 }), on);
  eye.reader = text;
  return { eye, on };
};

beforeEach(() => {
  bitmaps = [];
  vi.stubGlobal('createImageBitmap', async (from: unknown, x = 0, y = 0, w = 500, h = 500) => {
    const bitmap = { width: w, height: h, from, cut: [x, y, w, h], close: vi.fn() };
    bitmaps.push(bitmap);
    return bitmap;
  });
  const make2d = document.createElement.bind(document);
  vi.spyOn(document, 'createElement').mockImplementation(((name: string) => name === 'canvas'
    ? { getContext: () => ({ drawImage: () => undefined }), toBlob: (done: (b: Blob) => void) => done(new Blob(['x'])) }
    : make2d(name)) as typeof document.createElement);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Eye', () => {
  it('takes a picture when 2 readings agree, and never the same item again', async () => {
    const { eye, on } = make(reader(async () => result('HEAT')));
    await eye.frame(video);
    expect(on.shot).not.toHaveBeenCalled();
    for (let i = 0; i < 4; i++) await eye.frame(video);
    expect(on.shot).toHaveBeenCalledOnce();
    expect(on.shot.mock.calls[0][0]).toMatchObject({ side: 'spine', text: 'HEAT', titles: ['HEAT'] });
  });
  it('cuts the picture to the spine that the user tapped', async () => {
    const items = [{ x: 0, y: 0, w: 300, h: 1000 }, { x: 300, y: 0, w: 200, h: 1000 }];
    const text = reader(async () => result('HEAT', { items, picked: 1 }));
    const { eye, on } = make(text);
    eye.lookAt(0.4, 0.5);
    await eye.frame(video);
    await eye.frame(video);
    expect(text.read).toHaveBeenCalledWith(expect.anything(), { size: 1280, focus: { x: 0.4, y: 0.5 } });
    expect(on.seen).toHaveBeenLastCalledWith({ items: [{ x: 0, y: 0, w: 0.3, h: 1 }, { x: 0.3, y: 0, w: 0.2, h: 1 }], picked: 1, title: 'HEAT' });
    expect(bitmaps.at(-1)?.cut).toEqual([300, 0, 200, 1000]);
  });
  it('does not use a reading from before a tap or a new side', async () => {
    let answer: (r: OcrResult) => void = () => undefined;
    const { eye, on } = make(reader(() => new Promise((done) => (answer = done))));
    for (const change of [() => eye.lookAt(0.1, 0.5), () => (eye.side = 'cover'), () => (eye.paused = true)]) {
      on.seen.mockClear();
      const frame = eye.frame(video);
      await vi.waitFor(() => expect(bitmaps.length % 2).toBe(0));
      change();
      on.seen.mockClear();
      answer(result('HEAT'));
      await frame;
      expect(on.seen).not.toHaveBeenCalled();
      bitmaps = [];
    }
    expect(on.shot).not.toHaveBeenCalled();
  });
  it.each([
    ['the automatic picture goes off', (eye: Eye) => (eye.auto = false), 0],
    ['nothing changes', () => undefined, 1],
  ])('looks again after the photo is cut: %s', async (_, change, count) => {
    const { eye, on } = make(reader(async () => result('HEAT')));
    await eye.frame(video);
    const toBlob = vi.fn((done: (b: Blob) => void) => {
      change(eye);
      done(new Blob(['x']));
    });
    const before = document.createElement;
    vi.mocked(document.createElement).mockImplementation(((name: string) => (name === 'canvas' ? { getContext: () => ({ drawImage: () => undefined }), toBlob } : before(name))) as typeof document.createElement);
    await eye.frame(video);
    expect([toBlob.mock.calls.length, on.shot.mock.calls.length]).toEqual([1, count]);
  });
  it('takes nothing after it is closed, also if a reading ends then', async () => {
    let answer: (r: OcrResult) => void = () => undefined;
    const text = reader(async () => result('HEAT'));
    const { eye, on } = make(text);
    await eye.frame(video);
    text.read.mockImplementation(() => new Promise((done) => (answer = done)));
    const frame = eye.frame(video);
    await vi.waitFor(() => expect(text.read).toHaveBeenCalledTimes(2));
    eye.close();
    on.seen.mockClear();
    answer(result('HEAT'));
    await frame;
    expect([eye.paused, on.shot.mock.calls.length, on.seen.mock.calls.length]).toEqual([true, 0, 0]);
  });
  it('takes the side and the place of the tap, also if they change before the picture is ready', async () => {
    const text = reader(async () => result('HEAT'));
    const { eye } = make(text);
    eye.side = 'back';
    const back = eye.take(video);
    eye.side = 'spine';
    expect((await back)?.side).toBe('back');
    eye.lookAt(0.2, 0.5);
    const spine = eye.take(video);
    eye.lookAt(0.9, 0.5);
    await spine;
    expect(text.read.mock.lastCall?.[1]?.focus).toEqual({ x: 0.2, y: 0.5 });
  });
  it('takes a front by itself also if its back had the same text', async () => {
    const { eye, on } = make(reader(async () => result('HEAT')));
    eye.side = 'back';
    await eye.take(video);
    eye.side = 'spine';
    for (let i = 0; i < 3; i++) await eye.frame(video);
    expect(on.shot).toHaveBeenCalledOnce();
  });
  it('shows the spines but takes nothing if the automatic picture is off', async () => {
    const text = reader(async () => result('HEAT'));
    const { eye, on } = make(text);
    eye.auto = false;
    for (let i = 0; i < 3; i++) await eye.frame(video);
    expect(on.seen).toHaveBeenCalledTimes(3);
    expect(on.shot).not.toHaveBeenCalled();
    eye.side = 'cover';
    await eye.frame(video);
    expect(text.read).toHaveBeenCalledTimes(3);
  });
  it('never takes the back by itself', async () => {
    const text = reader(async () => result('HEAT'));
    const { eye } = make(text);
    eye.side = 'back';
    await eye.frame(video);
    expect(text.read).not.toHaveBeenCalled();
    expect(await eye.take(video)).toMatchObject({ side: 'back', titles: ['HEAT'] });
  });
  it('gives a picture with the button, and the camera then does not take the same item', async () => {
    const { eye, on } = make(reader(async () => result('HEAT')));
    expect((await eye.take(video))?.titles).toEqual(['HEAT']);
    await eye.frame(video);
    await eye.frame(video);
    expect(on.shot).not.toHaveBeenCalled();
  });
  it('gives 1 picture if the user taps while the camera reads the same item', async () => {
    const answers: Array<(r: OcrResult) => void> = [];
    const { eye, on } = make(reader(() => new Promise((done) => answers.push(done))));
    const first = eye.frame(video);
    await vi.waitFor(() => expect(answers).toHaveLength(1));
    answers[0](result('HEAT'));
    await first;
    const frame = eye.frame(video);
    await vi.waitFor(() => expect(answers).toHaveLength(2));
    const taken = eye.take(video);
    await vi.waitFor(() => expect(answers).toHaveLength(3));
    await eye.frame(video);
    answers[1](result('HEAT'));
    answers[2](result('HEAT'));
    await frame;
    expect([(await taken)?.titles, on.shot.mock.calls.length, answers.length]).toEqual([['HEAT'], 0, 3]);
  });
  it('gives no second picture if the user taps just after an automatic one', async () => {
    const { eye, on } = make(reader(async () => result('HEAT')));
    await eye.frame(video);
    await eye.frame(video);
    expect(on.shot).toHaveBeenCalledOnce();
    expect(await eye.take(video)).toBeNull();
    vi.useFakeTimers({ now: Date.now() + 2100 });
    expect((await eye.take(video))?.titles).toEqual(['HEAT']);
  });
  it('gives a picture of the next book by the same author', async () => {
    const two = (a: string, b: string): OcrResult => ({ ...result(a), lines: [line(a), { ...line(b), y: 200, h: 25 }] });
    const text = reader(async () => two('STEPHEN KING', 'CARRIE'));
    const { eye, on } = make(text);
    await eye.frame(video);
    await eye.frame(video);
    expect(on.shot).toHaveBeenCalledOnce();
    text.read.mockResolvedValue(two('STEPHEN KING', 'MISERY'));
    expect((await eye.take(video))?.text).toContain('MISERY');
  });
  it('can take an item by itself if its first picture was not used', async () => {
    const { eye, on } = make(reader(async () => result('HEAT')));
    await eye.frame(video);
    const real = globalThis.createImageBitmap as unknown as (...a: unknown[]) => Promise<unknown>;
    let cuts = 0;
    vi.stubGlobal('createImageBitmap', (...a: unknown[]) => {
      // The third picture of a frame is the cut for the photo.
      if (++cuts === 3) eye.lookAt(0.5, 0.5);
      return real(...a);
    });
    await eye.frame(video);
    expect(on.shot).not.toHaveBeenCalled();
    await eye.frame(video);
    await eye.frame(video);
    expect(on.shot).toHaveBeenCalledOnce();
  });
  it('gives a picture with the button also with no reader', async () => {
    const { eye } = make(null);
    await eye.frame(video);
    expect(bitmaps).toHaveLength(0);
    eye.lookAt(0.2, 0.5);
    const shot = await eye.take(video);
    expect(shot).toMatchObject({ side: 'spine', text: '', titles: [] });
    expect(bitmaps.at(-1)?.cut).toEqual([126, 40, 147, 920]);
  });
  it('goes on with photos only, if the reader gives an error or no answer', async () => {
    const broken = reader(async () => Promise.reject(new Error('x')));
    const first = make(broken);
    expect((await first.eye.take(video))?.titles).toEqual([]);
    expect([first.on.lost.mock.calls.length, broken.close.mock.calls.length, first.eye.reader]).toEqual([1, 1, null]);
    vi.useFakeTimers();
    const second = make(reader(() => new Promise(() => undefined)));
    const shot = second.eye.take(video);
    await vi.advanceTimersByTimeAsync(READ_MS - 1);
    expect(second.on.lost).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect((await shot)?.text).toBe('');
    expect(second.on.lost).toHaveBeenCalledOnce();
  });
  it('frees each picture of the camera, and the reader at the end', async () => {
    const text = reader(async () => result('HEAT'));
    const { eye, on } = make(text);
    await eye.frame(video);
    await eye.take(video);
    for (const b of bitmaps.filter((x) => x.from === video || x.cut[2] === 147)) expect(b.close).toHaveBeenCalledOnce();
    eye.close();
    expect(text.close).toHaveBeenCalledOnce();
    await eye.frame(video);
    expect(on.lost).not.toHaveBeenCalled();
  });
});

describe('readPhotos', () => {
  const photo = new Blob();
  it('takes the titles from the front', async () => {
    const read = vi.fn().mockResolvedValueOnce(result('HEAT')).mockResolvedValueOnce(result('BACK TEXT'));
    const got = await readPhotos(read, [{ side: 'back', photo }, { side: 'cover', photo }]);
    expect(got).toEqual({ texts: { cover: 'HEAT', back: 'BACK TEXT' }, titles: ['HEAT'] });
  });
  it('takes them from the back if the front has none, each 1 time', async () => {
    const read = vi.fn().mockResolvedValueOnce(result('')).mockResolvedValueOnce(result('HEAT'));
    expect((await readPhotos(read, [{ side: 'spine', photo }, { side: 'back', photo }])).titles).toEqual(['HEAT']);
    const same = await readPhotos(async () => result('HEAT'), [{ side: 'spine', photo }, { side: 'cover', photo }]);
    expect(same.titles).toEqual(['HEAT']);
  });
});
