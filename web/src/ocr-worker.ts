// The worker that reads text. It loads the runtime and the models 1 time.

import { InferenceSession, Tensor, env } from 'onnxruntime-web/wasm';

import { Ocr } from './ocr';
import type { OcrFiles, OcrReply, OcrRequest } from './ocr-messages';

let ocr: Promise<Ocr> | undefined;

async function get(url: string): Promise<Response> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${response.status} for ${url}`);
  return response;
}

async function load(files: OcrFiles): Promise<Ocr> {
  // Home Assistant does not isolate its pages, so threads are not available.
  env.wasm.numThreads = 1;
  env.wasm.wasmPaths = { wasm: files.wasm };
  const model = async (url: string): Promise<InferenceSession> =>
    InferenceSession.create(new Uint8Array(await (await get(url)).arrayBuffer()), { executionProviders: ['wasm'] });
  const chars = (await (await get(files.chars)).json()) as string[];
  const finder = await model(files.finder);
  return new Ocr(Tensor, finder, await model(files.reader), chars);
}

async function answer(request: OcrRequest): Promise<OcrReply> {
  const { id } = request;
  if (request.kind === 'load') {
    const start = performance.now();
    const loading = load(request.files);
    ocr = loading;
    // A model can load again after an error. The runtime cannot: that needs a new worker.
    loading.catch(() => {
      if (ocr === loading) ocr = undefined;
    });
    await loading;
    return { id, loaded: performance.now() - start };
  }
  try {
    if (!ocr) throw new Error('The models are not loaded');
    return { id, result: await (await ocr).read(request.image, request.options) };
  } finally {
    request.image.close();
  }
}

self.addEventListener('message', (event: MessageEvent<OcrRequest>) => {
  answer(event.data)
    .catch((err: unknown): OcrReply => ({ id: event.data.id, error: err instanceof Error ? err.message : String(err) }))
    .then((reply) => self.postMessage(reply));
});
