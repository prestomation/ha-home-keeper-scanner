// Looks at the camera picture: which item does the user mean, and when is a picture good?

import { FrameGate, sameTexts } from '../frames';
import type { OcrOptions, OcrResult } from '../ocr';
import { cutOut, guideFrame, toJpeg, visiblePart } from '../picture';
import { plainText, titleCandidates } from '../title';
import type { Cut, Side } from '../types';

export interface TextReader {
  read(image: ImageBitmap, options?: OcrOptions): Promise<OcrResult>;
  close(): void;
}

/** A picture of 1 item, with the text that the phone read on it. */
export interface Shot {
  side: Side;
  photo: Blob;
  text: string;
  titles: string[];
}

/** What the camera sees now. Each cut is a part of the visible picture, from 0 to 1. */
export interface Seen {
  items: Cut[];
  picked: number;
  title: string;
}

export interface EyeEvents {
  /** 2 readings agree, so the picture was taken with no tap. */
  shot(shot: Shot): void;
  seen(seen: Seen): void;
  /** The text reader stopped. Photos still work. */
  lost(): void;
}

/** iOS can end a worker and not tell the page, so a reading has this much time. */
export const READ_MS = 20000;
/** A spine has small text, so its picture is larger for the reader. */
const SIZE: Record<Side, number> = { cover: 960, back: 960, spine: 1280 };
/** A tap this soon after an automatic picture of the same item is for that picture. */
const SAME_TAP_MS = 2000;
const NOTHING: Seen = { items: [], picked: -1, title: '' };

interface Look {
  side: Side;
  cut: Cut;
  text: string;
  titles: string[];
  seen: Seen;
}

export class Eye {
  reader: TextReader | null = null;
  /** Take a picture with no tap. */
  auto = true;
  /** Do not look at all, for example while another screen is open. */
  paused = false;
  /** False if the user cannot see the camera picture now. */
  visible: () => boolean = () => true;
  private now: Side = 'spine';
  private point = { x: 0.5, y: 0.5 };
  /** A reading from before a tap or a change of the side does not count. */
  private turn = 0;
  private readonly gate = new FrameGate();
  private taking = false;
  private last: { titles: string[]; at: number } | null = null;

  constructor(
    private readonly box: () => { width: number; height: number },
    private readonly events: EyeEvents,
  ) {}

  private get blind(): boolean {
    return this.paused || !this.visible();
  }

  get side(): Side {
    return this.now;
  }

  set side(side: Side) {
    this.now = side;
    this.point = { x: 0.5, y: 0.5 };
    this.turn++;
    this.events.seen(NOTHING);
  }

  /** The user tapped this place of the visible picture, from 0 to 1. */
  lookAt(x: number, y: number): void {
    this.point = { x, y };
    this.turn++;
  }

  /** A reading that runs now does not count, for example because the reader changed. */
  reset(): void {
    this.turn++;
  }

  /** 1 frame of the camera. */
  async frame(video: HTMLVideoElement): Promise<void> {
    if (this.blind || this.taking || !this.reader || this.now === 'back' || (this.now === 'cover' && !this.auto)) return;
    const { turn } = this;
    const still = await this.still(video);
    try {
      const look = await this.look(still);
      if (turn !== this.turn || this.blind || !look) return;
      this.events.seen(look.seen);
      if (!this.auto || !this.gate.push(look.titles, Date.now())) return;
      const shot = await this.shot(still, look);
      if (turn !== this.turn || this.blind || !this.auto) return this.gate.forget(look.titles);
      this.last = { titles: look.titles, at: Date.now() };
      this.events.shot(shot);
    } finally {
      still.close();
    }
  }

  /**
   * The user tapped the button. This gives a picture also with no text. It is null if the
   * camera took a picture with the same texts by itself just before the tap.
   */
  async take(video: HTMLVideoElement): Promise<Shot | null> {
    const now = Date.now();
    this.taking = true;
    this.turn++;
    // The user can go to another side or place before the picture is ready.
    const aim = { side: this.now, point: this.point };
    let still: ImageBitmap | undefined;
    try {
      still = await this.still(video);
      const look = (await this.look(still, aim)) ?? { side: aim.side, cut: this.guide(still.width, still.height, aim), text: '', titles: [], seen: NOTHING };
      if (look.side !== 'back') {
        if (look.titles.length && this.last && now - this.last.at < SAME_TAP_MS && sameTexts(look.titles, this.last.titles)) return null;
        if (look.titles[0]) this.gate.accept(look.titles, Date.now());
      }
      return await this.shot(still, look);
    } finally {
      this.taking = false;
      still?.close();
    }
  }

  /** Read a picture. If there is no answer in time, the reader is lost and this rejects. */
  async read(image: ImageBitmap, options: OcrOptions): Promise<OcrResult> {
    const { reader } = this;
    if (!reader) throw new Error('No reader');
    try {
      return await readInTime(reader, image, options);
    } catch (err) {
      if (this.reader === reader) {
        this.reader = null;
        reader.close();
        this.events.seen(NOTHING);
        this.events.lost();
      }
      throw err;
    }
  }

  /** The part that a picture with no text shows, in a picture of this size. */
  guide(width: number, height: number, { side, point } = { side: this.now, point: this.point }): Cut {
    return guideFrame(width, height, side, side === 'spine' ? point.x * width : undefined);
  }

  close(): void {
    this.paused = true;
    this.reader?.close();
    this.reader = null;
  }

  private still(video: HTMLVideoElement): Promise<ImageBitmap> {
    const { width, height } = this.box();
    return cutOut(video, visiblePart(video.videoWidth, video.videoHeight, width, height));
  }

  private async shot(still: ImageBitmap, { side, cut, text, titles }: Look): Promise<Shot> {
    const part = await cutOut(still, cut);
    try {
      return { side, photo: await toJpeg(part), text, titles };
    } finally {
      part.close();
    }
  }

  /** Read the item that the user means. It is null if there is no reader. */
  private async look(still: ImageBitmap, aim = { side: this.now, point: this.point }): Promise<Look | null> {
    if (!this.reader) return null;
    const { side, point } = aim;
    const spine = side === 'spine';
    const { width, height } = still;
    const guide = this.guide(width, height, aim);
    const image = await cutOut(still, spine ? { x: 0, y: 0, w: width, h: height } : guide);
    const options = { size: SIZE[side], ...(spine && { focus: point }) };
    const result = await this.read(image, options).catch(() => null);
    if (!result) return null;
    const titles = titleCandidates(result.lines).map((c) => c.text);
    const part = ({ x, y, w, h }: Cut): Cut => ({ x: x / width, y: y / height, w: w / width, h: h / height });
    return {
      side,
      cut: result.items[result.picked] ?? guide,
      text: plainText(result.lines),
      titles,
      seen: { items: result.items.map(part), picked: result.picked, title: titles[0] ?? '' },
    };
  }
}

export type Read = (image: ImageBitmap, options: OcrOptions) => Promise<OcrResult>;

/** Read a picture. It rejects if there is no answer in time. */
export async function readInTime(reader: TextReader, image: ImageBitmap, options: OcrOptions): Promise<OcrResult> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error('No answer')), READ_MS)));
  try {
    return await Promise.race([reader.read(image, options), late]);
  } finally {
    clearTimeout(timer);
  }
}

/** The text of each photo, and the titles that it can have. */
export interface PhotoText {
  texts: Partial<Record<Side, string>>;
  titles: string[];
}

/** Read stored photos again with `Eye.read`. The titles come from the front of the item if they can. */
export async function readPhotos(
  read: Read,
  photos: Array<{ side: Side; photo: Blob }>,
): Promise<PhotoText> {
  const texts: Partial<Record<Side, string>> = {};
  const titles: string[] = [];
  const order: Side[] = ['cover', 'spine', 'back'];
  for (const { side, photo } of [...photos].sort((a, b) => order.indexOf(a.side) - order.indexOf(b.side))) {
    const { lines } = await read(await createImageBitmap(photo), { size: SIZE[side] });
    texts[side] = plainText(lines);
    if (side !== 'back' || !titles.length) titles.push(...titleCandidates(lines).map((c) => c.text));
  }
  return { texts, titles: [...new Set(titles)] };
}
