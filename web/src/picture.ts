// A still picture from the camera or from a file, cut to the guide frame.

import type { Side } from './types';

export interface Cut {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The shape of the guide frame, width divided by height. */
const SHAPE: Record<Side, number> = { cover: 0.72, back: 0.72, spine: 0.16 };
/** The guide frame fills this part of the picture. */
const FILL = 0.92;

/** The guide frame in a picture of this size. It is in the middle. */
export function guideFrame(width: number, height: number, side: Side): Cut {
  const h = Math.min(height * FILL, (width * FILL) / SHAPE[side]);
  const w = h * SHAPE[side];
  return { x: (width - w) / 2, y: (height - h) / 2, w, h };
}

/** The size that fits in `max` on the longest side. A small picture stays as it is. */
export function fitSize(width: number, height: number, max: number): { width: number; height: number } {
  const scale = Math.min(1, max / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** The part of the camera picture in the guide frame. */
export function grab(video: HTMLVideoElement, side: Side): Promise<ImageBitmap> {
  const cut = guideFrame(video.videoWidth, video.videoHeight, side);
  return createImageBitmap(video, Math.round(cut.x), Math.round(cut.y), Math.round(cut.w), Math.round(cut.h));
}

/** A JPEG of the picture, for the AI or as the cover. It has no camera data, such as the place. */
export async function toJpeg(image: ImageBitmap, max = 1280, quality = 0.85): Promise<Blob> {
  const { width, height } = fitSize(image.width, image.height, max);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.getContext('2d')?.drawImage(image, 0, 0, width, height);
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('No picture'))), 'image/jpeg', quality);
  });
}
