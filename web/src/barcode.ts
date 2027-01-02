// The barcode detector: the native one, or zxing from a lazy chunk.

import { FORMATS } from './barcode-formats';

export interface BarcodeDetector {
  /** The name for the debug view. */
  kind: string;
  detect(video: HTMLVideoElement): Promise<string[]>;
}

interface NativeDetector {
  detect(source: HTMLVideoElement): Promise<Array<{ rawValue: string }>>;
}
interface NativeDetectorClass {
  new (opts: { formats: string[] }): NativeDetector;
  getSupportedFormats?: () => Promise<string[]>;
}

/** The native detector if it reads a product code, else the zxing detector. */
export async function createBarcodeDetector(): Promise<BarcodeDetector> {
  const Native = (globalThis as unknown as { BarcodeDetector?: NativeDetectorClass }).BarcodeDetector;
  if (Native) {
    try {
      const supported = (await Native.getSupportedFormats?.()) ?? [...FORMATS];
      const formats = FORMATS.filter((f) => supported.includes(f));
      if (formats.length) {
        const native = new Native({ formats });
        return { kind: 'native', detect: async (video) => (await native.detect(video)).map((r) => r.rawValue) };
      }
    } catch {
      // Use the zxing chunk.
    }
  }
  const { createZxingDetector } = await import('./zxing-decoder');
  return { kind: 'zxing', ...createZxingDetector() };
}
