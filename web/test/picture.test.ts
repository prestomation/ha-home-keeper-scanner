import * as fc from 'fast-check';
import { expect, it, vi } from 'vitest';
import { cutOut, fitSize, guideFrame, toJpeg, visiblePart } from '../src/picture';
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
it('keeps the frame of a spine near the tap and in the picture', () => {
  const x = (at?: number): number => Math.round(guideFrame(1000, 1000, 'spine', at).x);
  expect([x(), x(200), x(0), x(1000)]).toEqual([426, 126, 0, 853]);
});
it('finds the part of the camera picture that a box shows', () => {
  expect(visiblePart(1920, 1080, 400, 400)).toEqual({ x: 420, y: 0, w: 1080, h: 1080 });
  expect(visiblePart(1080, 1920, 400, 300)).toEqual({ x: 0, y: 555, w: 1080, h: 810 });
  expect(visiblePart(640, 480, 0, 300)).toEqual({ x: 0, y: 0, w: 640, h: 480 });
});
it('cuts a part out in whole pixels, never an empty one', async () => {
  const make = vi.fn(async () => ({}));
  vi.stubGlobal('createImageBitmap', make);
  const source = {} as ImageBitmap;
  await cutOut(source, { x: 1.4, y: 2.6, w: 10.5, h: 0.2 });
  expect(make).toHaveBeenCalledWith(source, 1, 3, 11, 1);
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
