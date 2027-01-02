// What the scan screens get from a companion, and what they ask it to do.
//
// `scanner_kit/view.py` makes `ScanReader` and `ScanRow` with the same names.

import type { Side } from '../types';

/** The reader of the next picture. */
export interface ScanReader {
  /** The AI entity, or empty for the phone. The companion refuses a scan for another one. */
  id?: string;
  ai: boolean;
  name: string;
  /** The AI gets the photos. Else it gets the text that the phone read. */
  pictures: boolean;
  /** Why "Scan method: AI" cannot work now, as a text key, or empty. */
  problem: string;
  /** Why the phone reads, as a text key, or empty. */
  why: string;
}

/** A possible item for a row, for example from a search for the title. */
export interface ScanChoice {
  id: string;
  title: string;
  sub: string;
}

export type FieldValue = string | number | null;

export interface ScanRow {
  id: string;
  state: 'waiting' | 'reading' | 'ready' | 'failed';
  note: string;
  photos: Array<{ file: string; side: Side }>;
  fields: Record<string, FieldValue>;
  certainty: number;
  by: '' | 'ai' | 'phone';
  reader_name: string;
  /** The name of the companion that keeps this kind of item, or empty. */
  other_home: string;
  item_id: string | null;
  request_id: string | null;
  /** Seconds since the request went out, and until the answer. */
  passed: number | null;
  left: number | null;
  /** Seconds until an automatic picture goes to the AI. */
  hold: number;
  /** The number of newer results that the user did not see. */
  later: number;
  /** The possible titles of a new item, the best first. The id also names the result. */
  choices?: ScanChoice[];
  /** The companion looks for the title. The row does not change under a tap after it. */
  searching?: boolean;
}

/** An item that this scan added. */
export interface ScanAdded {
  id: string;
  title: string;
  sub: string;
  file: string;
  by: '' | 'ai' | 'phone';
  reader_name: string;
  certainty: number;
}

export interface ScanState {
  /** The name of the shelf. */
  place: string;
  reader: ScanReader;
  rows: ScanRow[];
  added: ScanAdded[];
  /** Take a picture with no tap. The companion keeps it for each person. */
  auto: boolean;
}

export interface NewPhoto {
  id: string;
  side: Side;
  photo: Blob;
  /** The text that the phone read on this side. */
  text: string;
  /** The possible titles, the best first. */
  titles: string[];
}

/** What the user asked for. */
export type ScanCommand =
  | ({ do: 'add'; auto: boolean } & NewPhoto)
  /** `id` is the row. The same `photo_id` again is the same photo. */
  | ({ do: 'add_photo'; photo_id: string } & NewPhoto)
  /** The user starts (or stops) to take the back, so a row that waits must not go yet. */
  | { do: 'wait_for_back'; id: string; on: boolean }
  | { do: 'add_title'; id: string; title: string }
  | { do: 'phone_result'; id: string; texts: Partial<Record<Side, string>>; titles: string[] }
  | { do: 'set_title'; id: string; title: string }
  | { do: 'confirm'; id: string; choice: string | null }
  | { do: 'remove'; id: string }
  | { do: 'stop'; id: string; request_id: string }
  | { do: 'try_again'; id: string }
  | { do: 'show_newest'; id: string }
  | { do: 'auto'; on: boolean }
  | { do: 'use_phone' };

export type Say = (key: string, values?: Record<string, string | number>) => string;

export interface ScanHost {
  /** The text for a key of `en.json`, in the language of the user. */
  say: Say;
  /**
   * Do it, and give the new state with `update`. If it was not done, reject with an error
   * that has a message in the language of the user, or an empty one. A second `add` with
   * the same id is the same scan, so it must not make a second row.
   */
  send(command: ScanCommand): Promise<void>;
  /** An address for a stored photo, which the browser can open. */
  photo(file: string): Promise<string>;
  /** Ask before something is lost. */
  confirm(title: string, body: string): Promise<boolean>;
  /** Show the new reading of an item in the library next to the old values. */
  compare?(id: string): void;
  /** The user went back to the choice of the shelf. */
  back(): void;
  /** The user finished the scan. */
  done(): void;
  /** Show the numbers for a test with a real phone. */
  debug?: boolean;
}
