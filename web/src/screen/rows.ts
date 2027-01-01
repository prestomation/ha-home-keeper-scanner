// The list of scanned items: the HTML for each state. Pure functions.

import { ICONS, aboutText, button, esc, timeText } from './html';
import type { Say, ScanReader, ScanRow } from './types';

/** Below this certainty, the screen says "Not sure". */
export const SURE = 0.7;

export interface RowView {
  say: Say;
  reader: ScanReader;
  /** The address of the small photo, if it is there. */
  photo?: string;
  /** Seconds since the state came from the companion. */
  since: number;
  /** The user types the title of this row. */
  typing?: boolean;
  /** The phone reads the photos of this row now. */
  phoneBusy?: boolean;
  /** The row is not in the companion yet, or could not be saved. */
  local?: 'saving' | 'unsaved' | 'changed';
}

const text = (value: unknown): string => (value === null || value === undefined ? '' : String(value));

/** The title of a row, or "New scan". */
export function rowTitle(say: Say, row: ScanRow): string {
  return row.choices?.[0]?.title || text(row.fields.title) || say('row.new');
}

/** True if the user must look at this result with care. */
export function isUnsure(row: Pick<ScanRow, 'certainty'>): boolean {
  return row.certainty < SURE;
}

/** The small text. It changes each second, so it is not in the HTML of the row. */
export function subText(row: ScanRow, v: RowView): string {
  const { say, since } = v;
  const note = row.note ? say(`note.${row.note}`) : '';
  if (v.local === 'unsaved') return say('error.not_saved');
  if (v.local === 'changed') return say('row.reader_changed');
  if (v.phoneBusy) return say('row.phone_reads');
  if (row.state === 'waiting') {
    const hold = Math.ceil(row.hold - since);
    if (row.hold > 0) return hold > 0 ? say('row.hold', { n: hold }) : say('row.hold_text');
    return row.left === null ? say('row.waiting_turn') : say('row.waiting_left', { left: aboutText(say, Math.max(0, row.left - since)) });
  }
  if (row.state === 'reading') {
    const time = timeText(say, (row.passed ?? 0) + since);
    const left = row.left === null ? 0 : row.left - since;
    return left > 0 ? say('row.passed_left', { time, left: aboutText(say, left) }) : say('row.passed', { time });
  }
  if (row.state === 'failed') return note;
  const facts = row.choices?.[0]?.sub || ['format', 'year', 'creator'].map((k) => text(row.fields[k])).filter(Boolean).join(' · ');
  return [facts, note].filter(Boolean).join('. ');
}

function tag(row: ScanRow, v: RowView): string {
  const [key, look] = v.local === 'saving'
    ? ['saving', 'wait']
    : v.local
      ? ['failed', 'bad']
      : row.state === 'ready' && isUnsure(row)
        ? ['not_sure', 'warn']
        : { waiting: ['waiting', 'wait'], reading: ['reading', 'wait'], ready: ['ready', 'ok'], failed: ['failed', 'bad'] }[row.state];
  return `<span class="hks-tag ${look}">${esc(v.say(`row.${key}`))}</span>`;
}

function actions(row: ScanRow, v: RowView): string {
  const { say } = v;
  const act = (key: string, name: string, look: 'primary' | 'tonal' | 'text' = 'text', data = {}): string =>
    button(say(`action.${key}`), name, look, { id: row.id, ...data });
  if (v.local === 'saving' || v.phoneBusy) return '';
  // With a problem of the AI, nothing goes out before the user chooses the phone.
  if (v.local) return act('remove', 'drop-local') + (v.reader.problem ? '' : act('try_again', 'send-local', 'tonal'));
  const phone = row.photos.length ? act('read_on_phone', 'phone') : '';
  const back = v.reader.ai && v.reader.pictures && !row.photos.some((p) => p.side === 'back') ? act('add_back', 'back-side') : '';
  if (row.state === 'waiting') return row.hold - v.since > 0 ? back + act('remove', 'undo', 'tonal') : back + phone;
  if (row.state === 'reading') return phone + act('stop', 'stop', 'text', { request: row.request_id ?? '' });
  const type = act('type_title', 'type');
  if (row.state === 'failed') return `${phone}${back}${type}${v.reader.ai ? act('try_again', 'again', 'tonal') : ''}`;
  const newest = row.later > 0 ? act('show_newest', 'newest', 'tonal') : '';
  // The phone has read it, or the AI gave an error. The user can ask the AI with a tap.
  const ask = v.reader.ai && !row.item_id && (row.note || row.by === 'phone') ? act('read_with_ai', 'again') : '';
  const more = isUnsure(row) && !row.item_id ? back : '';
  return `${newest}${more}${ask}${row.item_id ? act('compare', 'compare', 'primary') : act('change', 'type') + act('confirm', 'confirm', 'primary')}`;
}

/** The other possible items. 1 tap takes one of them. */
function others(row: ScanRow, say: Say): string {
  const list = row.state === 'ready' ? (row.choices ?? []).slice(1, 4) : [];
  if (!list.length) return '';
  const items = list
    .map((c) => `<button type="button" data-act="choose" data-id="${esc(row.id)}" data-choice="${esc(c.id)}"><b>${esc(c.title)}</b><small>${esc(c.sub)}</small></button>`)
    .join('');
  return `<div class="hks-others"><span>${esc(say('scan.choose'))}</span>${items}</div>`;
}

export function titleForm(say: Say, id: string, value: string): string {
  return `<form class="hks-type" data-form="title" data-id="${esc(id)}"><input name="title" maxlength="300" autocomplete="off" required value="${esc(value)}" aria-label="${esc(say('field.title'))}" placeholder="${esc(say('scan.title_placeholder'))}">${button(say('action.cancel'), 'type-cancel', 'text')}<button type="submit" class="hks-btn primary">${esc(say('action.save'))}</button></form>`;
}

/** The HTML of a row. `subText` goes in the element with `data-sub`. */
export function rowHtml(row: ScanRow, v: RowView): string {
  const { say } = v;
  const title = rowTitle(say, row);
  const image = v.photo ? `<img src="${esc(v.photo)}" alt="">` : '<span class="hks-blank" aria-hidden="true"></span>';
  const home = row.state === 'ready' && row.other_home ? `<p class="hks-home">${esc(say('row.other_home', { name: row.other_home }))}</p>` : '';
  const remove = v.local || row.hold - v.since > 0 ? '' : `<button type="button" class="hks-x" data-act="remove" data-id="${esc(row.id)}" aria-label="${esc(`${say('action.remove')}: ${title}`)}">${ICONS.remove}</button>`;
  const body = v.typing ? titleForm(say, row.id, text(row.choices?.[0]?.title ?? row.fields.title)) : `${others(row, say)}<div class="hks-acts">${actions(row, v)}</div>`;
  return `<li class="hks-row ${row.state}" data-row="${esc(row.id)}" tabindex="-1">${image}<div class="hks-main"><b>${esc(title)}</b><small data-sub></small>${tag(row, v)}</div>${remove}${home}${body}</li>`;
}
