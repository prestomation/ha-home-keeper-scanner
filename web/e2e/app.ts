// The page of the browser test. It loads the text reader as a companion does.

import './demo';

import type { OcrResult } from '../src/ocr';
import { titleCandidates } from '../src/title';

/** Draw a cover or a spine, so the test needs no picture with a license. */
function draw(title: string, turn: number): OffscreenCanvas {
  const canvas = turn ? new OffscreenCanvas(260, 1000) : new OffscreenCanvas(900, 1200);
  const ctx = canvas.getContext('2d') as OffscreenCanvasRenderingContext2D;
  ctx.fillStyle = '#1b2a41';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate((turn * Math.PI) / 180);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#f5f1e6';
  ctx.font = 'bold 96px sans-serif';
  ctx.fillText(title, 0, turn ? -20 : -200);
  ctx.font = '30px sans-serif';
  ctx.fillText('A FILM BY NOBODY', 0, turn ? 70 : 300);
  return canvas;
}

async function read(picture: ImageBitmapSource): Promise<OcrResult & { titles: string[] }> {
  const { startOcr } = await import('../src/start-ocr');
  const client = await startOcr();
  try {
    const result = await client.read(await createImageBitmap(picture));
    return { ...result, titles: titleCandidates(result.lines).map((c) => c.text) };
  } finally {
    client.close();
  }
}

Object.assign(window, {
  readDrawn: (title: string, turn: number) => read(draw(title, turn)),
  readFile: async (url: string) => read(await (await fetch(url)).blob()),
});
