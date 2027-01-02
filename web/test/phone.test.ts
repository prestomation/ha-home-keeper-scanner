import * as fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { READ_MS, type TextReader } from '../src/screen/eye';
import { PhoneReader, type PhoneReaderHost } from '../src/screen/phone';
import { START_MS, type StartReader } from '../src/screen/start';

type Row = Parameters<PhoneReader['read']>[0][number];
const row = (id: string): Row => ({ id, photos: [{ file: `${id}.jpg`, side: 'cover' }] });
const answer = (text: string) => ({ lines: [{ text, conf: 0.99, x: 150, y: 30, w: 300, h: 60 }], items: [], picked: -1 });
const flush = async (): Promise<void> => {
  for (let i = 0; i < 40; i++) await Promise.resolve();
};

/** A reader whose answers wait for the test. */
function make(start?: StartReader) {
  const open: Array<{ ok(text: string): void; fail(): void }> = [];
  const readers: Array<{ closed: boolean }> = [];
  const got: string[] = [];
  const lost: string[][] = [];
  const host: PhoneReaderHost = {
    photo: async (file) => `/photos/${file}`,
    done: vi.fn(async (id: string, { titles }) => void got.push(`${id}:${titles.join()}`)),
    failed: (ids) => void lost.push(ids),
    changed: vi.fn(),
  };
  const phone = new PhoneReader(host, start ?? (async () => {
    const reader = { closed: false };
    readers.push(reader);
    return {
      read: () => new Promise((resolve, reject) => open.push({ ok: (text) => resolve(answer(text) as never), fail: () => reject(new Error('no')) })),
      close: () => void (reader.closed = true),
    };
  }));
  return { phone, host, open, readers, got, lost };
}

const fetched = vi.fn();
beforeEach(() => {
  fetched.mockReset().mockImplementation(async () => ({ ok: true, blob: async () => new Blob(['x']) }));
  vi.stubGlobal('fetch', fetched);
  vi.stubGlobal('createImageBitmap', async () => ({ close: () => undefined }));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('PhoneReader', () => {
  it('reads the rows in order with 1 reader, and closes it after the last one', async () => {
    const t = make();
    void t.phone.read([row('a'), row('b')]);
    void t.phone.read([row('b'), row('c')]);
    await flush();
    expect(fetched.mock.calls).toEqual([['/photos/a.jpg']]);
    expect(['a', 'b', 'c', 'd'].map((id) => t.phone.has(id))).toEqual([true, true, true, false]);
    for (const text of ['HEAT', 'RONIN', 'ALIEN']) {
      expect(t.open).toHaveLength(1);
      t.open.pop()?.ok(text);
      await flush();
    }
    expect(t.got).toEqual(['a:HEAT', 'b:RONIN', 'c:ALIEN']);
    expect(t.readers).toEqual([{ closed: true }]);
    expect(t.lost).toEqual([]);
    expect(t.phone.has('c')).toBe(false);
  });

  it('works with a host that is a class, and tells it each step', async () => {
    const steps: boolean[][] = [];
    class Host implements PhoneReaderHost {
      base = '/class/';
      async photo(file: string): Promise<string> {
        return this.base + file;
      }
      async done(): Promise<void> {
        this.base = '/next/';
      }
      failed = vi.fn();
      changed(): void {
        steps.push(['a', 'b'].map((id) => phone.has(id)));
      }
    }
    const host = new Host();
    const phone = new PhoneReader(host, async () => ({ read: async () => answer('HEAT') as never, close: () => undefined }));
    await phone.read([row('a'), row('b')]);
    expect(fetched.mock.calls.flat()).toEqual(['/class/a.jpg', '/next/b.jpg']);
    expect(host.failed).not.toHaveBeenCalled();
    expect(steps).toEqual([[true, true], [false, true], [false, false]]);
  });

  it('goes on with a new reader after a reading that fails, or that takes too long', async () => {
    vi.useFakeTimers();
    const t = make();
    void t.phone.read([row('a'), row('b'), row('c')]);
    await flush();
    t.open.pop()?.fail();
    await flush();
    expect(t.readers).toEqual([{ closed: true }, { closed: false }]);
    await vi.advanceTimersByTimeAsync(READ_MS);
    await flush();
    t.open.pop()?.ok('ALIEN');
    await flush();
    expect(t.lost).toEqual([['a'], ['b']]);
    expect(t.got).toEqual(['c:ALIEN']);
    expect(t.readers).toHaveLength(3);
  });

  it('keeps the reader if only a photo or a save fails', async () => {
    const t = make();
    fetched.mockImplementationOnce(async () => ({ ok: false, status: 404, blob: async () => new Blob(['404: Not Found']) }));
    vi.mocked(t.host.done).mockRejectedValueOnce(new Error('full'));
    void t.phone.read([row('a'), row('b'), row('c')]);
    await flush();
    t.open.pop()?.ok('RONIN');
    await flush();
    t.open.pop()?.ok('ALIEN');
    await flush();
    expect(t.lost).toEqual([['a'], ['b']]);
    expect(t.got).toEqual(['c:ALIEN']);
    expect(t.readers).toHaveLength(1);
  });

  it('gives up all rows if the reader does not start, and can try again', async () => {
    vi.useFakeTimers();
    let works = false;
    const t = make(async () => {
      if (!works) throw new Error('no');
      return { read: async () => answer('HEAT') as never, close: () => undefined };
    });
    await t.phone.read([row('a'), row('b'), row('b')]);
    expect(t.lost).toEqual([['a', 'b']]);
    expect(vi.getTimerCount()).toBe(0);
    works = true;
    await t.phone.read([row('a')]);
    expect(t.got).toEqual(['a:HEAT']);
  });

  it('saves nothing after the user left', async () => {
    const t = make();
    void t.phone.read([row('a'), row('b')]);
    await flush();
    t.phone.close();
    expect(t.readers).toEqual([{ closed: true }]);
    expect(t.phone.has('a')).toBe(false);
    t.open.pop()?.ok('HEAT');
    await flush();
    expect([t.got, t.lost, t.open]).toEqual([[], [], []]);
  });

  it('closes a reader that starts after the user left', async () => {
    let ready = (_: TextReader): void => undefined;
    const close = vi.fn();
    const t = make(() => new Promise((resolve) => (ready = resolve)));
    void t.phone.read([row('a')]);
    await flush();
    t.phone.close();
    const read = vi.fn(async () => answer('HEAT') as never);
    ready({ read, close });
    await flush();
    expect(close).toHaveBeenCalled();
    expect(fetched).not.toHaveBeenCalled();
    // It stays closed.
    await t.phone.read([row('b')]);
    expect([t.got, t.lost, t.phone.has('b'), read.mock.calls]).toEqual([[], [], false, []]);
  });

  it('gives up a reader that never starts, and closes it if it comes late', async () => {
    vi.useFakeTimers();
    const starts: Array<{ stop: AbortSignal; ok(reader: TextReader): void }> = [];
    const t = make((stop) => new Promise((ok) => starts.push({ stop, ok })));
    void t.phone.read([row('a'), row('b')]);
    await vi.advanceTimersByTimeAsync(START_MS - 1);
    expect([t.lost, starts[0].stop.aborted]).toEqual([[], false]);
    await vi.advanceTimersByTimeAsync(1);
    expect([t.lost, starts[0].stop.aborted]).toEqual([[['a', 'b']], true]);
    const late = { read: vi.fn(), close: vi.fn() };
    starts[0].ok(late);
    await flush();
    expect(late.close).toHaveBeenCalledTimes(1);
    // The user can try again, and a reader that started has no limit.
    void t.phone.read([row('a')]);
    const close = vi.fn();
    starts[1].ok({ read: async () => answer('HEAT') as never, close });
    await flush();
    expect(t.got).toEqual(['a:HEAT']);
    await vi.advanceTimersByTimeAsync(START_MS);
    expect([t.lost.length, starts[1].stop.aborted, vi.getTimerCount()]).toEqual([1, false, 0]);
    // The user leaves during a start.
    void t.phone.read([row('c')]);
    t.phone.close();
    await flush();
    expect([starts[2].stop.aborted, t.lost.length, vi.getTimerCount()]).toEqual([true, 1, 0]);
  });

  type Wait = { what: string; ok(): void; fail(): void };
  /** Each step of the work waits for the test, and the host writes down what it hears. */
  function slow() {
    const waits: Wait[] = [];
    const readers: Array<{ closed: boolean }> = [];
    const heard: string[] = [];
    const got: string[] = [];
    const lost: string[] = [];
    const later = <T>(what: string, value: () => T): Promise<T> =>
      new Promise((resolve, reject) => waits.push({ what, ok: () => resolve(value()), fail: () => reject(new Error(what)) }));
    fetched.mockImplementation(() => later('load', () => ({ ok: true, blob: async () => new Blob(['x']) })));
    const phone = new PhoneReader({
      photo: (file) => (heard.push('photo'), later('address', () => file)),
      done: (id) => (heard.push('done'), later('done', () => void got.push(id))),
      failed: (ids) => (heard.push('failed'), void lost.push(...ids)),
      changed: () => void heard.push('changed'),
    }, () => later('start', () => {
      const reader = { closed: false };
      readers.push(reader);
      return { read: () => later('read', () => answer('HEAT') as never), close: () => void (reader.closed = true) };
    }));
    return { phone, waits, readers, heard, got, lost };
  }

  it('asks for no photo if the user leaves just after the start', async () => {
    for (let ticks = 0; ticks < 6; ticks++) {
      const close = vi.fn();
      const t = make(async () => ({ read: vi.fn(), close }));
      const photo = vi.spyOn(t.host, 'photo');
      void t.phone.read([row('a')]);
      for (let i = 0; i < ticks; i++) await Promise.resolve();
      const before = photo.mock.calls.length;
      t.phone.close();
      await flush();
      expect([close.mock.calls.length, photo.mock.calls.length, t.lost]).toEqual([1, before, []]);
    }
  });

  it('gives each row 1 result and closes each reader, whatever fails, and says nothing after the end', async () => {
    const steps = fc.array(fc.oneof(
      { weight: 3, arbitrary: fc.record({ do: fc.constant('read' as const), n: fc.nat(5), photos: fc.integer({ min: 1, max: 2 }) }) },
      { weight: 9, arbitrary: fc.record({ do: fc.constant('end' as const), n: fc.nat(3), ok: fc.boolean() }) },
      { weight: 1, arbitrary: fc.record({ do: fc.constant('close' as const) }) },
    ), { maxLength: 40, size: 'max' });
    await fc.assert(fc.asyncProperty(steps, async (list) => {
      const t = slow();
      const asked: string[] = [];
      let silent: number | null = null;
      const end = async (i: number, ok: boolean): Promise<void> => {
        const [wait] = t.waits.splice(i % t.waits.length, 1);
        wait[ok ? 'ok' : 'fail']();
        await flush();
      };
      for (const one of list) {
        if (one.do === 'close') {
          t.phone.close();
          silent ??= t.heard.length;
        } else if (one.do === 'end') {
          if (t.waits.length) await end(one.n, one.ok);
        } else {
          const id = `r${one.n}`;
          if (silent === null && !t.phone.has(id)) asked.push(id);
          void t.phone.read([{ id, photos: [{ file: 'a', side: 'cover' as const }, { file: 'b', side: 'back' as const }].slice(0, one.photos) }]);
          expect(t.phone.has(id)).toBe(silent === null);
        }
        await flush();
        // 1 reader, and 1 picture in it.
        expect(t.readers.filter((reader) => !reader.closed).length + t.waits.filter(({ what }) => what === 'start').length).toBeLessThanOrEqual(1);
        expect(t.waits.filter(({ what }) => what === 'read').length).toBeLessThanOrEqual(1);
        if (silent !== null) expect(t.heard.length, 'a call after the end').toBe(silent);
      }
      for (let i = 0; i < 200 && t.waits.length; i++) await end(0, true);
      expect(t.waits).toEqual([]);
      const results = [...t.got, ...t.lost].sort();
      if (silent === null) expect(results).toEqual(asked.sort());
      else {
        expect(t.heard.length, 'a call after the end').toBe(silent);
        expect(results.every((id) => results.filter((x) => x === id).length <= asked.filter((x) => x === id).length)).toBe(true);
      }
      expect(t.readers.every((reader) => reader.closed)).toBe(true);
    }), { numRuns: 300 });
  });
});
