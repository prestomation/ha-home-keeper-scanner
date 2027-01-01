// The messages between the page and the text worker.

import type { OcrOptions, OcrResult } from './ocr';

/** The addresses of the files that the worker loads. All are on the Home Assistant server. */
export interface OcrFiles {
  wasm: string;
  finder: string;
  reader: string;
  chars: string;
}

export type OcrRequest =
  | { kind: 'load'; id: number; files: OcrFiles }
  | { kind: 'read'; id: number; image: ImageBitmap; options: OcrOptions };

export type OcrReply =
  | { id: number; loaded: number }
  | { id: number; result: OcrResult }
  | { id: number; error: string };
