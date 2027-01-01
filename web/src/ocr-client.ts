// The page side of the text worker.

import type { OcrOptions, OcrResult } from './ocr';
import type { OcrFiles, OcrReply, OcrRequest } from './ocr-messages';

/** True if this browser can read text: WebAssembly, and a canvas in a worker. */
export function canReadText(): boolean {
  return typeof Worker === 'function' && typeof WebAssembly === 'object' && typeof OffscreenCanvas === 'function';
}

type Request = OcrRequest extends infer R ? (R extends { id: number } ? Omit<R, 'id'> : never) : never;

/** Loads the models when `load` is called, and frees all the memory with `close`. */
export class OcrClient {
  /** The time to load, in milliseconds. */
  loadMs = 0;
  private readonly waiting = new Map<number, { resolve: (r: OcrReply) => void; reject: (e: Error) => void }>();
  private nextId = 1;
  private failed: Error | null = null;

  constructor(private readonly worker: Worker) {
    worker.addEventListener('message', (event: MessageEvent<OcrReply>) => {
      const reply = event.data;
      const call = this.waiting.get(reply.id);
      this.waiting.delete(reply.id);
      if ('error' in reply) call?.reject(new Error(reply.error));
      else call?.resolve(reply);
    });
    worker.addEventListener('messageerror', () => this.fail('The text worker gave an answer that is not readable'));
    worker.addEventListener('error', (event) => this.fail(event.message || 'The text worker stopped'));
  }

  async load(files: OcrFiles): Promise<void> {
    const reply = await this.ask({ kind: 'load', files });
    if ('loaded' in reply) this.loadMs = reply.loaded;
  }

  /** Read a picture. The worker takes the picture, so do not use it after this call. */
  async read(image: ImageBitmap, options: OcrOptions = {}): Promise<OcrResult> {
    let reply: OcrReply;
    try {
      reply = await this.ask({ kind: 'read', image, options }, [image]);
    } catch (err) {
      // After a transfer this does nothing. Else it frees the picture.
      image.close();
      throw err;
    }
    if (!('result' in reply)) throw new Error('The text worker gave no result');
    return reply.result;
  }

  close(): void {
    this.fail('The scan is closed');
  }

  private ask(request: Request, transfer: Transferable[] = []): Promise<OcrReply> {
    if (this.failed) return Promise.reject(this.failed);
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      try {
        this.worker.postMessage({ ...request, id }, transfer);
      } catch (err) {
        this.waiting.delete(id);
        reject(err as Error);
      }
    });
  }

  /** After this, each question gets the error at once. The caller makes a new client. */
  private fail(message: string): void {
    if (this.failed) return;
    this.failed = new Error(message);
    this.worker.terminate();
    for (const call of this.waiting.values()) call.reject(this.failed);
    this.waiting.clear();
  }
}
