// The text reader loads only when something must be read.

import type { TextReader } from './eye';

/** After `stop`, nobody waits for the reader, so it can end. */
export type StartReader = (stop: AbortSignal) => Promise<TextReader>;

export const startReader: StartReader = async (stop) => (await import('../start-ocr')).startOcr(stop);

/** iOS can end a worker and not tell the page. The first start also downloads about 9 MB. */
export const START_MS = 120000;

/** Start a reader. It rejects if there is no answer in time, or after `stop.abort()`. */
export function startInTime(start: StartReader, stop: AbortController): Promise<TextReader> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => stop.abort(), START_MS);
    stop.signal.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(new Error('The text reader did not start'));
    });
    start(stop.signal).then((reader) => {
      clearTimeout(timer);
      // Nobody waits for a reader that comes too late.
      if (stop.signal.aborted) reader.close();
      else resolve(reader);
    }, (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}
