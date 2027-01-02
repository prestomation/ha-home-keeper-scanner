// Starts the text reader. Import this module with a dynamic import: nothing of the text
// reader then loads before the user opens the scan.

import { files, workerUrl } from 'scan-kit-files';

import { OcrClient } from './ocr-client';

/** The text reader, with its models loaded. The first time it downloads about 9 MB. */
export async function startOcr(): Promise<OcrClient> {
  const client = new OcrClient(new Worker(workerUrl, { type: 'module' }));
  try {
    await client.load(files);
    return client;
  } catch (err) {
    client.close();
    throw err;
  }
}
