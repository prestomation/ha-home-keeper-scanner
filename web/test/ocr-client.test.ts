import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OcrClient, canReadText } from '../src/ocr-client';
import type { OcrReply, OcrRequest } from '../src/ocr-messages';

class FakeWorker extends EventTarget {
  sent: OcrRequest[] = [];
  terminate = vi.fn();
  postMessage(request: OcrRequest): void {
    this.sent.push(request);
  }
  reply(data: OcrReply): void {
    this.dispatchEvent(new MessageEvent('message', { data }));
  }
}
const files = { wasm: 'a', finder: 'b', reader: 'c', chars: 'd' };
const image = { close: () => undefined } as ImageBitmap;
const result = { lines: [], ms: 5, found: 0, items: [], picked: -1 };
let worker: FakeWorker;
let client: OcrClient;

beforeEach(() => {
  worker = new FakeWorker();
  client = new OcrClient(worker as unknown as Worker);
});

describe('OcrClient', () => {
  it('loads the files and keeps the time', async () => {
    const done = client.load(files);
    expect(worker.sent).toEqual([{ kind: 'load', id: 1, files }]);
    worker.reply({ id: 1, loaded: 42 });
    await done;
    expect(client.loadMs).toBe(42);
  });
  it('gives each answer to its own question', async () => {
    const first = client.read(image);
    const second = client.read(image, { maxLines: 3 });
    worker.reply({ id: 2, result: { ...result, ms: 2 } });
    worker.reply({ id: 1, result: { ...result, ms: 1 } });
    expect((await first).ms).toBe(1);
    expect((await second).ms).toBe(2);
    expect(worker.sent[1]).toMatchObject({ options: { maxLines: 3 } });
  });
  it('gives the error of the worker', async () => {
    const read = client.read(image);
    worker.reply({ id: 1, error: 'no memory' });
    await expect(read).rejects.toThrow('no memory');
  });
  it('fails all questions when the worker stops', async () => {
    const reads = [client.read(image), client.read(image)];
    worker.dispatchEvent(new ErrorEvent('error', { message: 'gone' }));
    for (const read of reads) await expect(read).rejects.toThrow('gone');
  });
  it('stops the worker and the open questions on close', async () => {
    const read = client.read(image);
    client.close();
    await expect(read).rejects.toThrow('closed');
    expect(worker.terminate).toHaveBeenCalledOnce();
    worker.reply({ id: 1, result });
  });
  it('frees a picture that the browser does not send', async () => {
    const late = { close: vi.fn() };
    worker.postMessage = () => {
      throw new Error('detached');
    };
    await expect(client.read(late as unknown as ImageBitmap)).rejects.toThrow('detached');
    expect(late.close).toHaveBeenCalledOnce();
    client.close();
  });
  it('gives the error at once after the worker stopped, and frees the picture', async () => {
    worker.dispatchEvent(new MessageEvent('messageerror'));
    const late = { close: vi.fn() };
    await expect(client.read(late as unknown as ImageBitmap)).rejects.toThrow('not readable');
    expect(late.close).toHaveBeenCalledOnce();
    expect(worker.terminate).toHaveBeenCalledOnce();
    await expect(client.load(files)).rejects.toThrow('not readable');
    expect(worker.sent).toEqual([]);
    client.close();
    await expect(client.read(late as unknown as ImageBitmap)).rejects.toThrow('not readable');
  });
});

it('needs a worker, WebAssembly and a canvas in the worker', () => {
  vi.stubGlobal('Worker', class {});
  vi.stubGlobal('OffscreenCanvas', class {});
  expect(canReadText()).toBe(true);
  vi.stubGlobal('OffscreenCanvas', undefined);
  expect(canReadText()).toBe(false);
  vi.unstubAllGlobals();
});
