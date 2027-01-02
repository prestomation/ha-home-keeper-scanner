// Makes the page load all its files, and then lets the browser block the network.

import { files, workerUrl } from 'scan-kit-files';

import { OcrClient } from '../src/ocr-client';
import type { OcrFiles } from '../src/ocr-messages';

async function inMemory(url: string, type?: string): Promise<string> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${response.status} for ${url}`);
  const blob = await response.blob();
  return URL.createObjectURL(type ? new Blob([blob], { type }) : blob);
}

/**
 * After this, the browser refuses each fetch, image, script, beacon and socket of this page.
 * A page can only make its policy stricter, so no code of the page can undo it. A worker that
 * starts from memory gets the same policy. The policy does not stop a call from browser to
 * browser, so that part of the browser goes away. It also does not stop a link to another
 * page, and this page has no code that opens one.
 */
export function lockNetwork(): void {
  const meta = document.createElement('meta');
  meta.httpEquiv = 'Content-Security-Policy';
  meta.content = "default-src 'none'; script-src blob: 'wasm-unsafe-eval'; worker-src blob:; connect-src blob:; img-src blob:; style-src 'unsafe-inline'; form-action 'none'";
  document.head.append(meta);
  for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection']) Object.defineProperty(window, name, { value: undefined, configurable: false, writable: false });
}

/** Get each file of the text reader, and give a function that starts a reader from memory. */
export async function loadReader(): Promise<() => Promise<OcrClient>> {
  const names = Object.keys(files) as Array<keyof OcrFiles>;
  const [worker, ...urls] = await Promise.all([
    inMemory(workerUrl, 'text/javascript'),
    ...names.map((name) => inMemory(files[name], name === 'wasm' ? 'application/wasm' : undefined)),
  ]);
  const local = Object.fromEntries(names.map((name, i) => [name, urls[i]])) as unknown as OcrFiles;
  return async () => {
    const client = new OcrClient(new Worker(worker, { type: 'module' }));
    try {
      await client.load(local);
      return client;
    } catch (err) {
      client.close();
      throw err;
    }
  };
}
