// Small parts for the HTML of the scan screens. All text from outside goes through `esc`.

import type { Say } from './types';

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/** Text that is safe in HTML and in an attribute. */
export function esc(text: unknown): string {
  return String(text ?? '').replace(/[&<>"']/g, (c) => ESCAPES[c]);
}

const icon = (path: string): string =>
  `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${path}</svg>`;

export const ICONS = {
  ai: icon('<path d="M10 4l1.8 5.2L17 11l-5.2 1.8L10 18l-1.8-5.2L3 11l5.2-1.8z"/><path d="M19 3v4M17 5h4M19 16v4M17 18h4"/>'),
  phone: icon('<rect x="6" y="2" width="12" height="20" rx="2"/><path d="M10 18h4"/>'),
  back: icon('<path d="M15 5l-7 7 7 7"/>'),
  light: icon('<path d="M9 18h6M10 21h4M8 14a6 6 0 1 1 8 0c-.7.7-1 1.3-1 2H9c0-.7-.3-1.3-1-2z"/>'),
  remove: icon('<path d="M6 6l12 12M18 6L6 18"/>'),
};

/** A button. `act` and the data go to the listener of the screen. */
export function button(label: string, act: string, look: 'primary' | 'tonal' | 'text' = 'tonal', data: Record<string, string> = {}): string {
  const more = Object.entries(data).map(([k, v]) => ` data-${k}="${esc(v)}"`).join('');
  return `<button type="button" class="hks-btn ${look}" data-act="${act}"${more}>${esc(label)}</button>`;
}

/** A row of choices, of which 1 is on. */
export function choices(name: string, label: string, on: string, options: Array<[value: string, label: string]>): string {
  const items = options
    .map(([value, text]) => `<button type="button" role="radio" aria-checked="${value === on}" data-act="${name}" data-value="${esc(value)}">${esc(text)}</button>`)
    .join('');
  return `<div class="hks-seg" role="radiogroup" aria-label="${esc(label)}">${items}</div>`;
}

/** "45 s" or "2 min 5 s". From 10 minutes, only the minutes. */
export function timeText(say: Say, seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const n = Math.floor(total / 60);
  if (!n) return say('time.s', { n: total });
  const s = total % 60;
  return n >= 10 || !s ? say('time.min', { n }) : say('time.min_s', { n, s });
}

/** An estimate, which must not look exact: steps of 10 seconds, then whole minutes. */
export function aboutText(say: Say, seconds: number): string {
  return seconds < 60 ? timeText(say, Math.max(10, Math.ceil(seconds / 10) * 10)) : say('time.min', { n: Math.ceil(seconds / 60) });
}
