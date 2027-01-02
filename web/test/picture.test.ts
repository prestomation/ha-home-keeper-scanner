import * as fc from 'fast-check';
import { expect, it, vi } from 'vitest';
import { fitSize, grab, guideFrame, toJpeg } from '../src/picture';
import type { Side } from '../src/types';

const px = fc.integer({ min: 1, max: 5000 });
it('keeps the guide frame in the middle of the picture', async () => {
  await fc.assert(fc.property(px, px, fc.constantFrom<Side>('cover', 'spine', 'back'), (w, h, side) => {
    const cut = guideFrame(w, h, side);
    expect(cut.w).toBeLessThanOrEqual(w * 0.92 + 1e-6);
    expect(cut.h).toBeLessThanOrEqual(h * 0.92 + 1e-6);
    expect(cut.x * 2 + cut.w).toBeCloseTo(w, 4);
    expect(cut.y * 2 + cut.h).toBeCloseTo(h, 4);
    expect(cut.w / cut.h).toBeCloseTo(side === 'spine' ? 0.16 : 0.72, 6);
  }));
});
it('makes a picture smaller, never larger', () => {
  expect(fitSize(4000, 3000, 1280)).toEqual({ width: 1280, height: 960 });
  expect(fitSize(300, 200, 1280)).toEqual({ width: 300, height: 200 });
  expect(fitSize(9000, 1, 1280)).toEqual({ width: 1280, height: 1 });
});
it('takes the part of the camera picture in the guide frame', async () => {
  const make = vi.fn(async () => ({}));
  vi.stubGlobal('createImageBitmap', make);
  const video = { videoWidth: 1000, videoHeight: 1000 } as HTMLVideoElement;
  await grab(video, 'spine');
  expect(make).toHaveBeenCalledWith(video, 426, 40, 147, 920);
  vi.unstubAllGlobals();
});
it('makes a JPEG of the limited size, or gives an error', async () => {
  const drawImage = vi.fn();
  const blob = new Blob();
  const canvas = { width: 0, height: 0, getContext: () => ({ drawImage }), toBlob: vi.fn((done: (b: Blob | null) => void) => done(blob)) };
  vi.spyOn(document, 'createElement').mockReturnValue(canvas as unknown as HTMLElement);
  const image = { width: 2560, height: 1000 } as ImageBitmap;
  expect(await toJpeg(image)).toBe(blob);
  expect([canvas.width, canvas.height]).toEqual([1280, 500]);
  expect(drawImage).toHaveBeenCalledWith(image, 0, 0, 1280, 500);
  expect(canvas.toBlob).toHaveBeenCalledWith(expect.any(Function), 'image/jpeg', 0.85);
  canvas.toBlob.mockImplementation((done) => done(null));
  await expect(toJpeg(image)).rejects.toThrow('No picture');
  vi.restoreAllMocks();
});
