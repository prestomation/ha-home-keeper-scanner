// Starts the text reader. Import this module with a dynamic import: nothing of the text
// reader then loads before the user opens the scan.

import { files, workerUrl } from 'scan-kit-files';

import { OcrClient } from './ocr-client';

/** The text reader, with its models loaded. The first time it downloads about 9 MB. */
export async function startOcr(stop?: AbortSignal): Promise<OcrClient> {
  if (stop?.aborted) throw new Error('The scan is closed');
  const client = new OcrClient(new Worker(workerUrl, { type: 'module' }));
  // A worker that gives no answer must end too.
  stop?.addEventListener('abort', () => client.close());
  try {
    await client.load(files);
    return client;
  } catch (err) {
    client.close();
    throw err;
  }
}
