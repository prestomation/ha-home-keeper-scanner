// Reads text in a picture, in the browser: find the lines, then read each line.
//
// The models are PP-OCRv6 tiny (Apache-2.0). `ocr-worker.ts` runs this class off the
// main thread, so the camera picture does not stop.

import type { InferenceSession, Tensor } from 'onnxruntime-web/wasm';

import { decodeSteps, isMixedScript, latinMask, type Reading } from './decode';
import { convexHull, growBox, isTall, readingFrame, regions, smallestBox, type Point } from './geometry';
import { itemAt, shelfItems } from './shelf';
import type { Box, Cut, TextLine } from './types';

/** The numbers of the models, from their `inference.yml`. */
const PIXEL_THRESHOLD = 0.2;
const BOX_THRESHOLD = 0.4;
const GROW = 1.4;
const MEAN = [0.485, 0.456, 0.406];
const SPREAD = [0.229, 0.224, 0.225];
const LINE_HEIGHT = 48;
const MAX_LINE_WIDTH = 2000;
const MIN_TEXT_PX = 9;

export interface OcrOptions {
  /** The longest side of the picture for the search of lines. */
  size?: number;
  /** Read only this many lines, the largest first. */
  maxLines?: number;
  /**
   * Read only the item at this place, such as 1 spine of a shelf. Each number is a part of
   * the picture, from 0 to 1.
   */
  focus?: { x: number; y: number };
}

export interface OcrResult {
  lines: TextLine[];
  /** The time in milliseconds. */
  ms: number;
  /** The number of lines that were found, before the limit. */
  found: number;
  /** The items that stand side by side, if `focus` was given. */
  items: Cut[];
  /** The index of the item at `focus`, or -1. */
  picked: number;
}

type MakeTensor = new (type: 'float32', data: Float32Array, dims: number[]) => Tensor;

export class Ocr {
  private readonly chars: string[];
  private readonly latin: Uint8Array;

  constructor(
    private readonly tensor: MakeTensor,
    private readonly finder: InferenceSession,
    private readonly reader: InferenceSession,
    chars: string[],
  ) {
    this.chars = ['', ...chars, ' '];
    this.latin = latinMask(this.chars);
  }

  async read(image: ImageBitmap, { size = 960, maxLines = 12, focus }: OcrOptions = {}): Promise<OcrResult> {
    const start = performance.now();
    const found = (await this.find(image, size)).sort((a, b) => b.w * b.h - a.w * a.h);
    const shelf = focus ? shelfItems(found, image.width, image.height) : [];
    const picked = focus ? itemAt(shelf, focus.x * image.width, focus.y * image.height) : -1;
    const boxes = (shelf[picked]?.boxes ?? (focus ? [] : found)).slice(0, maxLines);
    const { turn, known } = await this.direction(image, boxes.filter(isTall).slice(0, 3));
    const lines: TextLine[] = [];
    for (const box of boxes) {
      const boxTurn = isTall(box) ? turn : 0;
      const reading = known.get(box) ?? (await this.readBox(image, box, boxTurn));
      if (reading.text) lines.push({ ...reading, ...readingFrame(box, boxTurn, image.width, image.height) });
    }
    return { lines, ms: performance.now() - start, found: found.length, items: shelf.map((s) => s.cut), picked };
  }

  /** Does the text of a spine read down (90) or up (-90)? Try both on the largest lines. */
  private async direction(image: ImageBitmap, boxes: Box[]): Promise<{ turn: number; known: Map<Box, Reading> }> {
    const down = new Map<Box, Reading>();
    const up = new Map<Box, Reading>();
    for (const box of boxes) {
      down.set(box, await this.readBox(image, box, 90));
      up.set(box, await this.readBox(image, box, -90));
    }
    const score = (m: Map<Box, Reading>): number =>
      [...m.values()].reduce((sum, r) => sum + r.conf * r.text.length, 0);
    return score(down) >= score(up) ? { turn: 90, known: down } : { turn: -90, known: up };
  }

  private async find(image: ImageBitmap, size: number): Promise<Box[]> {
    const scale = Math.min(1, size / Math.max(image.width, image.height));
    const side = (v: number): number => Math.max(32, Math.round((v * scale) / 32) * 32);
    const width = side(image.width);
    const height = side(image.height);
    const data = draw(width, height, (ctx) => ctx.drawImage(image, 0, 0, width, height));
    const input = toPlanes(data, (v, c) => (v / 255 - MEAN[c]) / SPREAD[c]);
    const map = await this.run(this.finder, input, height, width);
    const sx = image.width / width;
    const sy = image.height / height;
    const out: Box[] = [];
    for (const region of regions(map.data as Float32Array, width, height, PIXEL_THRESHOLD)) {
      if (region.score < BOX_THRESHOLD) continue;
      const points = region.points.map(([x, y]): Point => [x * sx, y * sy]);
      const box = smallestBox(convexHull(points));
      if (!box || Math.min(box.w, box.h) < 3) continue;
      const grown = growBox(box, GROW);
      if (Math.min(grown.w, grown.h) >= MIN_TEXT_PX) out.push(grown);
    }
    return out;
  }

  private async readBox(image: ImageBitmap, box: Box, turn: number): Promise<Reading> {
    const [length, thickness] = turn ? [box.h, box.w] : [box.w, box.h];
    const scale = LINE_HEIGHT / thickness;
    const width = Math.max(24, Math.min(MAX_LINE_WIDTH, Math.ceil((length * scale) / 8) * 8));
    const data = draw(width, LINE_HEIGHT, (ctx) => {
      ctx.imageSmoothingQuality = 'high';
      ctx.translate(width / 2, LINE_HEIGHT / 2);
      ctx.scale(width / length, scale);
      ctx.rotate(-(box.t + (turn * Math.PI) / 180));
      ctx.translate(-box.cx, -box.cy);
      ctx.drawImage(image, 0, 0);
    });
    const out = await this.run(this.reader, toPlanes(data, (v) => v / 127.5 - 1), LINE_HEIGHT, width);
    const [, steps, size] = out.dims;
    if (size !== this.chars.length) throw new Error(`The text model has ${size} characters, not ${this.chars.length}`);
    const scores = out.data as Float32Array;
    const reading = decodeSteps(scores, steps, this.chars);
    return isMixedScript(reading.text) ? decodeSteps(scores, steps, this.chars, this.latin) : reading;
  }

  private async run(model: InferenceSession, input: Float32Array, height: number, width: number): Promise<Tensor> {
    const feeds = { [model.inputNames[0]]: new this.tensor('float32', input, [1, 3, height, width]) };
    return (await model.run(feeds))[model.outputNames[0]] as Tensor;
  }
}

function draw(width: number, height: number, paint: (ctx: OffscreenCanvasRenderingContext2D) => void): Uint8ClampedArray {
  const ctx = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('No canvas');
  paint(ctx);
  return ctx.getImageData(0, 0, width, height).data;
}

/** RGBA pixels to 3 planes in the order blue, green, red. */
function toPlanes(pixels: Uint8ClampedArray, map: (value: number, plane: number) => number): Float32Array {
  const count = pixels.length / 4;
  const out = new Float32Array(3 * count);
  for (let plane = 0; plane < 3; plane++) {
    for (let i = 0; i < count; i++) out[plane * count + i] = map(pixels[i * 4 + 2 - plane], plane);
  }
  return out;
}
