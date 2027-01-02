import { afterEach, expect, it, vi } from 'vitest';
import { startOcr } from '../src/start-ocr';

class FakeWorker extends EventTarget {
  static all: FakeWorker[] = [];
  terminate = vi.fn();
  constructor(readonly url: string, readonly options: WorkerOptions) {
    super();
    FakeWorker.all.push(this);
  }
  postMessage(): void {}
  loaded(): void {
    this.dispatchEvent(new MessageEvent('message', { data: { id: 1, loaded: 5 } }));
  }
}

afterEach(() => {
  FakeWorker.all = [];
  vi.unstubAllGlobals();
});

it('ends a worker that gives no answer when nobody waits for it', async () => {
  vi.stubGlobal('Worker', FakeWorker);
  const stop = new AbortController();
  const start = startOcr(stop.signal);
  expect(FakeWorker.all[0].terminate).not.toHaveBeenCalled();
  stop.abort();
  await expect(start).rejects.toThrow('closed');
  expect(FakeWorker.all[0].terminate).toHaveBeenCalledOnce();
  // No new worker starts after the end.
  await expect(startOcr(stop.signal)).rejects.toThrow('closed');
  expect(FakeWorker.all).toHaveLength(1);
});

it('gives a reader that is loaded', async () => {
  vi.stubGlobal('Worker', FakeWorker);
  const start = startOcr();
  FakeWorker.all[0].loaded();
  expect((await start).loadMs).toBe(5);
  expect([FakeWorker.all[0].url, FakeWorker.all[0].options]).toEqual(['worker.js', { type: 'module' }]);
  expect(FakeWorker.all[0].terminate).not.toHaveBeenCalled();
});
