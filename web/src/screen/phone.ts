// Reads stored photos on this phone, with no camera and no screen of its own.

import { startInTime, startReader, type StartReader } from './start';
import { readInTime, readPhotos, type PhotoText, type Read, type TextReader } from './eye';
import type { ScanRow } from './types';

type Photos = Pick<ScanRow, 'id' | 'photos'>;

export interface PhoneReaderHost {
  /** The address of a stored photo, with its login. */
  photo(file: string): Promise<string>;
  /** Save the result of a row. */
  done(id: string, result: PhotoText): Promise<unknown>;
  /** The rows that got no result. */
  failed(ids: string[], error: unknown): void;
  /** The phone reads another row now, or no row. */
  changed(): void;
}

/** Load the photos of a row, and read them. */
export async function readStored(read: Read, address: (file: string) => Promise<string>, photos: ScanRow['photos']): Promise<PhotoText> {
  const load = async (file: string): Promise<Blob> => {
    const response = await fetch(await address(file));
    if (!response.ok) throw new Error(String(response.status));
    return response.blob();
  };
  return readPhotos(read, await Promise.all(photos.map(async ({ file, side }) => ({ side, photo: await load(file) }))));
}

/** Reads rows in order, 1 at a time. The text reader is in memory only while there is a row. */
export class PhoneReader {
  private line: Photos[] = [];
  private reader: TextReader | null = null;
  private running = false;
  private closed = false;
  private starting: AbortController | null = null;

  constructor(
    private readonly host: PhoneReaderHost,
    private readonly start: StartReader = startReader,
  ) {}

  /** True if the row waits for this phone, or if the phone reads it. */
  has(id: string): boolean {
    return this.line.some((row) => row.id === id);
  }

  /** Read these rows too. A row that is in the line already is read 1 time. */
  async read(rows: Photos[]): Promise<void> {
    if (this.closed) return;
    for (const row of rows) if (!this.has(row.id)) this.line.push(row);
    this.host.changed();
    if (this.running) return;
    this.running = true;
    while (this.line.length) await this.next(this.line[0]);
    this.running = false;
    this.stop();
  }

  /** The user left the page. The host hears nothing more, also not of a row that failed. */
  close(): void {
    this.closed = true;
    this.line = [];
    this.starting?.abort();
    this.stop();
  }

  private async next(row: Photos): Promise<void> {
    let lost = [row.id];
    try {
      if (!this.reader) {
        // With no reader, no row can be read.
        lost = this.line.map(({ id }) => id);
        this.reader = await startInTime(this.start, (this.starting = new AbortController()));
        lost = [row.id];
        if (this.closed) return this.stop();
      }
      const result = await readStored((image, options) => this.ask(image, options), (file) => this.host.photo(file), row.photos);
      if (!this.closed) await this.host.done(row.id, result);
    } catch (error) {
      if (!this.closed) this.host.failed(lost, error);
    }
    this.line = this.line.filter(({ id }) => !lost.includes(id));
    if (this.closed) this.stop();
    else this.host.changed();
  }

  private async ask(...[image, options]: Parameters<Read>): ReturnType<Read> {
    if (!this.reader) throw new Error('No reader');
    try {
      return await readInTime(this.reader, image, options);
    } catch (error) {
      // The next row gets a new reader.
      this.stop();
      throw error;
    }
  }

  private stop(): void {
    this.reader?.close();
    this.reader = null;
  }
}
