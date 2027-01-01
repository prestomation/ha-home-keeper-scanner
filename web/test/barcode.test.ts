import { afterEach, describe, expect, it, vi } from 'vitest';
import { createBarcodeDetector } from '../src/barcode';

const native = (formats: string[] | Error): void => {
  vi.stubGlobal('BarcodeDetector', class {
    constructor(readonly opts: { formats: string[] }) {}
    static getSupportedFormats = async (): Promise<string[]> => {
      if (formats instanceof Error) throw formats;
      return formats;
    };
    detect = async (): Promise<Array<{ rawValue: string }>> => [{ rawValue: this.opts.formats.join() }];
  });
};
const video = { videoWidth: 0, videoHeight: 0 } as HTMLVideoElement;
afterEach(() => vi.unstubAllGlobals());

describe('createBarcodeDetector', () => {
  it('uses the native detector with the product codes only', async () => {
    native(['qr_code', 'ean_13', 'upc_a']);
    const detector = await createBarcodeDetector();
    expect(detector.kind).toBe('native');
    expect(await detector.detect(video)).toEqual(['ean_13,upc_a']);
  });
  it.each([['no product code', ['qr_code']], ['an error', new Error('x')]])('uses zxing for %s', async (_, formats) => {
    native(formats as string[] | Error);
    expect((await createBarcodeDetector()).kind).toBe('zxing');
  });
  it('uses zxing when there is no native detector', async () => {
    const detector = await createBarcodeDetector();
    expect(detector.kind).toBe('zxing');
    expect(await detector.detect(video)).toEqual([]);
  });
});
