import * as fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { READ_MS, type TextReader } from '../src/screen/eye';
import { PhoneReader, type PhoneReaderHost } from '../src/screen/phone';

type Row = Parameters<PhoneReader['read']>[0][number];
const row = (id: string): Row => ({ id, photos: [{ file: `${id}.jpg`, side: 'cover' }] });
const answer = (text: string) => ({ lines: [{ text, conf: 0.99, x: 150, y: 30, w: 300, h: 60 }], items: [], picked: -1 });
const flush = async (): Promise<void> => {
  for (let i = 0; i < 40; i++) await Promise.resolve();
};

/** A reader whose answers wait for the test. */
function make(start?: () => Promise<TextReader>) {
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
    fetched.mockImplementationOnce(async () => ({ ok: false, status: 404 }));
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
    let works = false;
    const t = make(async () => {
      if (!works) throw new Error('no');
      return { read: async () => answer('HEAT') as never, close: () => undefined };
    });
    await t.phone.read([row('a'), row('b')]);
    expect(t.lost).toEqual([['a', 'b']]);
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

  it('gives each row 1 result, whatever fails', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(fc.tuple(fc.integer({ min: 0, max: 5 }), fc.boolean()), { maxLength: 12 }), async (steps) => {
        const t = make();
        const asked: string[] = [];
        for (const [n, fails] of steps) {
          const id = `r${n}`;
          if (!t.phone.has(id)) asked.push(id);
          void t.phone.read([row(id)]);
          await flush();
          expect(t.open.length).toBeLessThanOrEqual(1);
          if (fails) t.open.pop()?.fail();
          await flush();
        }
        for (let i = 0; i < 20 && t.open.length; i++) {
          t.open.pop()?.ok('HEAT');
          await flush();
        }
        expect([...t.got.map((x) => x.split(':')[0]), ...t.lost.flat()].sort()).toEqual(asked.sort());
        expect(t.readers.every((reader) => reader.closed)).toBe(true);
      }),
    );
  });
});
