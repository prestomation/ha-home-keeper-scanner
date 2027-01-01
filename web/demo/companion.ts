// A small companion in the page, for a test with a real phone. It keeps all in memory. Its
// AI is not an AI: it waits and then gives the text that the phone read.
//
// The real rules are in `scanner_kit/queue.py`. This file has only what the test needs.

import type { ScanCommand, ScanReader, ScanRow, ScanState } from '../src/screen';

export const AI_SECONDS = 20;
export const HOLD_SECONDS = 5;
const BACK_SECONDS = 60;

export const PHONE: ScanReader = { ai: false, name: '', pictures: false, problem: '', why: 'ai_not_chosen' };
export const PRETEND_AI: ScanReader = { ai: true, name: 'Pretend AI (sends nothing)', pictures: true, problem: '', why: '' };

interface Item {
  id: string;
  state: ScanRow['state'];
  note: string;
  photos: ScanRow['photos'];
  title: string;
  by: ScanRow['by'];
  /** The titles that the phone read, the best first. */
  titles: string[];
  /** When the row can go out, and when its request went out. */
  from: number;
  started: number | null;
  /** The answer of the AI came after the phone text, so the user can choose it. */
  later: string;
  request: number;
}

export const nice = (text: string): string =>
  text.toLowerCase().replace(/(^|[\s\-(])(\p{L})/gu, (_, before: string, letter: string) => before + letter.toUpperCase());

export class DemoCompanion {
  private items: Item[] = [];
  private added: ScanState['added'] = [];
  private auto = true;
  private requests = 0;
  private readonly files = new Map<string, string>();

  constructor(
    private reader: ScanReader,
    private readonly now: () => number,
    private readonly changed: (state: ScanState) => void,
    private readonly address: (photo: Blob) => string = (photo) => URL.createObjectURL(photo),
  ) {}

  state(): ScanState {
    const now = this.now();
    return { place: 'Test shelf', reader: this.reader, rows: this.items.map((i) => this.row(i, now)), added: this.added, auto: this.auto };
  }

  use(reader: ScanReader): void {
    this.reader = reader;
    this.changed(this.state());
  }

  async photo(file: string): Promise<string> {
    return this.files.get(file) ?? '';
  }

  /** Call this some times each second. 1 request is open at a time. */
  tick(): void {
    const now = this.now();
    const open = this.items.find((i) => i.started !== null);
    if (open) {
      if (now - (open.started as number) < AI_SECONDS) return;
      this.answer(open);
    } else {
      const next = this.items.find((i) => i.state === 'waiting' && i.from <= now);
      if (!next) return;
      next.state = 'reading';
      next.started = now;
      next.request = ++this.requests;
    }
    this.changed(this.state());
  }

  async send(command: ScanCommand): Promise<void> {
    const now = this.now();
    const item = 'id' in command ? this.items.find((i) => i.id === command.id) : undefined;
    if (command.do === 'add') {
      if (item) return;
      const made = this.make(command.id, command.titles);
      made.photos = [this.keep(command.id, command.side, command.photo)];
      if (this.reader.ai) {
        made.state = 'waiting';
        made.from = now + (command.auto ? HOLD_SECONDS : 0);
      } else this.byPhone(made);
      this.items.push(made);
    } else if (command.do === 'add_title') {
      this.items.push({ ...this.make(command.id, []), state: 'ready', title: command.title });
    } else if (command.do === 'auto') this.auto = command.on;
    else if (command.do === 'use_phone') this.reader = PHONE;
    else if (item) this.change(item, command, now);
    this.changed(this.state());
  }

  private change(item: Item, command: ScanCommand, now: number): void {
    if (command.do === 'add_photo') {
      item.photos.push(this.keep(command.photo_id, command.side, command.photo));
      item.from = now;
      if (item.started === null) item.state = 'waiting';
    } else if (command.do === 'wait_for_back') {
      if (item.state === 'waiting') item.from = now + (command.on ? BACK_SECONDS : HOLD_SECONDS);
    } else if (command.do === 'phone_result') {
      // With no title, the row stays as it was, and an AI can still read it.
      if (!command.titles.length) return;
      item.titles = command.titles;
      this.byPhone(item);
    } else if (command.do === 'set_title') Object.assign(item, { state: 'ready', note: '', title: command.title });
    else if (command.do === 'try_again') Object.assign(item, { state: 'waiting', note: '', from: now });
    else if (command.do === 'show_newest') Object.assign(item, { title: item.later, later: '', by: 'ai' });
    else if (command.do === 'stop') Object.assign(item, { started: null, state: 'failed', note: 'scan_stopped' });
    else if (command.do === 'remove') this.items = this.items.filter((i) => i !== item);
    else if (command.do === 'confirm') {
      this.items = this.items.filter((i) => i !== item);
      this.added = [...this.added, {
        id: item.id, title: item.title, sub: '', file: item.photos[0]?.file ?? '', by: item.by, reader_name: this.nameOf(item), certainty: 0.9,
      }];
    }
  }

  private make(id: string, titles: string[]): Item {
    return { id, state: 'waiting', note: '', photos: [], title: '', by: '', titles, from: 0, started: null, later: '', request: 0 };
  }

  private keep(name: string, side: 'cover' | 'spine' | 'back', photo: Blob): { file: string; side: 'cover' | 'spine' | 'back' } {
    this.files.set(name, this.address(photo));
    return { file: name, side };
  }

  private byPhone(item: Item): void {
    const title = nice(item.titles[0] ?? '');
    if (title) Object.assign(item, { state: 'ready', by: 'phone', title, note: '' });
    else Object.assign(item, { state: 'failed', note: 'scan_no_title' });
  }

  private answer(item: Item): void {
    const title = nice(item.titles[0] ?? '');
    item.started = null;
    // The user did not wait, so the answer is only offered.
    if (item.state === 'ready') item.later = title;
    else if (title) Object.assign(item, { state: 'ready', by: 'ai', title, note: '' });
    else Object.assign(item, { state: 'failed', note: 'scan_no_title' });
  }

  private nameOf(item: Item): string {
    return item.by === 'ai' ? PRETEND_AI.name : '';
  }

  private row(item: Item, now: number): ScanRow {
    const passed = item.started === null ? null : now - item.started;
    return {
      id: item.id, state: item.state, note: item.note, photos: item.photos, fields: item.title ? { title: item.title } : {},
      certainty: item.title ? 0.9 : 0, by: item.by, reader_name: this.nameOf(item), other_home: '', item_id: null,
      request_id: passed === null ? null : String(item.request), passed, left: passed === null ? null : Math.max(0, AI_SECONDS - passed),
      hold: item.state === 'waiting' ? Math.max(0, item.from - now) : 0, later: item.later ? 1 : 0,
    };
  }
}
