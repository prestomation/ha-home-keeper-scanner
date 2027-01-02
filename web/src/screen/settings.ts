// The scan part of the settings of a companion, for an admin.

import { button, choices, esc } from './html';
import { focused, sameControl } from './list';
import type { Say, ScanReader } from './types';

export type ScanWith = 'automatic' | 'ai' | 'phone';

export interface ScanSettingsState {
  setting: ScanWith;
  /** The AI that an admin chose, or empty for the one that Home Assistant prefers. */
  picked: string;
  entities: Array<{ id: string; name: string }>;
  /** The reader for a scan that starts now. */
  reader: ScanReader;
  photos: { count: number; bytes: number };
  /** The number of items with photos that the phone read. */
  on_phone: number;
}

export interface ScanSettingsHost {
  say: Say;
  set(change: { setting?: ScanWith; picked?: string }): Promise<void>;
  deletePhotos(): Promise<void>;
  /** The user wants to choose items to read again. */
  readAgain(): void;
  confirm(title: string, body: string): Promise<boolean>;
}

/** The question before items are read again. With an AI it says how many requests go out. */
export function readAgainQuestion(say: Say, n: number, reader: ScanReader): { title: string; body: string } {
  const body = reader.ai ? say('again.body_ai', { n, name: reader.name }) : say('again.body_phone', { n });
  return { title: say('again.title'), body };
}

/** What reads now, with the reason if it is the phone. */
export function usedNow(say: Say, reader: ScanReader): string {
  return reader.ai ? say('settings.used_ai', { name: reader.name }) : say('settings.used_phone', { why: reader.why ? say(`note.${reader.why}`) : '' }).trim();
}

/** "0.4", "54". The language decides the sign between the digits. */
function megabytes(bytes: number, language?: string): string {
  // A small photo is not "0 MB".
  const mb = bytes && Math.max(bytes / 1e6, 0.1);
  return new Intl.NumberFormat(language, { maximumFractionDigits: mb < 10 ? 1 : 0 }).format(mb);
}

export class ScanSettings {
  readonly element = document.createElement('section');

  constructor(
    private readonly host: ScanSettingsHost,
    private state: ScanSettingsState,
    private readonly language?: string,
  ) {
    this.element.className = 'hks hks-settings';
    this.element.addEventListener('click', (event) => {
      const data = (event.target as Element).closest<HTMLElement>('[data-act]')?.dataset;
      if (data?.act === 'setting') void this.save(host.set({ setting: data.value as ScanWith }));
      else if (data?.act === 'delete') void this.deletePhotos();
      else if (data?.act === 'choose-items') host.readAgain();
    });
    this.element.addEventListener('change', (event) => {
      void this.save(host.set({ picked: (event.target as HTMLSelectElement).value }));
    });
    this.render();
  }

  update(state: ScanSettingsState): void {
    this.state = state;
    this.render();
  }

  private async save(work: Promise<void>): Promise<void> {
    try {
      await work;
    } catch (err) {
      this.render();
      const message = this.element.querySelector('.hks-say') as HTMLElement;
      message.textContent = (err as Error | undefined)?.message || this.host.say('error.not_saved');
    }
  }

  private async deletePhotos(): Promise<void> {
    const { say } = this.host;
    const n = this.state.photos.count;
    if (await this.host.confirm(say('settings.delete_title'), say('settings.delete_body', { n }))) await this.save(this.host.deletePhotos());
  }

  private render(): void {
    const { say } = this.host;
    const { setting, picked, entities, reader, photos, on_phone } = this.state;
    const row = (title: string, sub: string, control: string): string =>
      `<div class="hks-set"><div><b>${esc(title)}</b><small>${esc(sub)}</small></div>${control}</div>`;
    const options: Array<[string, string]> = (['automatic', 'ai', 'phone'] as const).map((v) => [v, say(`settings.scan_with.${v}`)]);
    // An entity that is gone stays in the list, so the setting does not change by itself.
    const known = !picked || entities.some((e) => e.id === picked) ? entities : [...entities, { id: picked, name: picked }];
    const select = `<select aria-label="${esc(say('settings.ai'))}">${[{ id: '', name: say('settings.ai_preferred') }, ...known]
      .map((e) => `<option value="${esc(e.id)}"${e.id === picked ? ' selected' : ''}>${esc(e.name)}</option>`)
      .join('')}</select>`;
    const size = say('settings.photos_size', { n: photos.count, size: megabytes(photos.bytes, this.language) });
    const active = focused(this.element);
    this.element.innerHTML = [
      row(say('settings.scan_with'), usedNow(say, reader), choices('setting', say('settings.scan_with'), setting, options)),
      setting === 'ai' ? row(say('settings.ai'), say('settings.ai_warning'), select) : '',
      row(say('settings.photos'), size, photos.count ? button(say('settings.delete_photos'), 'delete') : ''),
      row(say('settings.again'), say('settings.again_count', { n: on_phone }), button(say('action.choose_items'), 'choose-items')),
      '<p class="hks-say" role="status" aria-live="polite"></p>',
    ].join('');
    if (active) sameControl(active, this.element)?.focus({ preventScroll: true });
  }
}
