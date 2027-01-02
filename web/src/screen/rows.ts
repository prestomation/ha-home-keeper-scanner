// The list of scanned items: the HTML for each state. Pure functions.

import { ICONS, aboutText, button, esc, timeText } from './html';
import { SURE, rowActs, type RowAct, type RowFacts } from './rules';
import type { Say, ScanRow } from './types';

export interface RowView extends RowFacts {
  say: Say;
  /** The address of the small photo, if it is there. */
  photo?: string;
  /** The user types the title of this row. */
  typing?: boolean;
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
  const reads = (): string => {
    const time = timeText(say, (row.passed ?? 0) + since);
    const left = row.left === null ? 0 : row.left - since;
    return left > 0 ? say('row.passed_left', { time, left: aboutText(say, left) }) : say('row.passed', { time });
  };
  if (row.state === 'reading') return reads();
  if (row.state === 'failed') return note;
  const facts = row.choices?.[0]?.sub || ['format', 'year', 'creator'].map((k) => text(row.fields[k])).filter(Boolean).join(' · ');
  return [facts, note, row.request_id && reads()].filter(Boolean).join('. ');
}

function tag(row: ScanRow, v: RowView): string {
  const [key, look] = v.local === 'saving'
    ? ['saving', 'wait']
    : v.local
      ? ['failed', 'bad']
      : row.searching
        ? ['reading', 'wait']
        : row.state === 'ready' && isUnsure(row)
          ? ['not_sure', 'warn']
          : { waiting: ['waiting', 'wait'], reading: ['reading', 'wait'], ready: ['ready', 'ok'], failed: ['failed', 'bad'] }[row.state];
  return `<span class="hks-tag ${look}">${esc(v.say(`row.${key}`))}</span>`;
}

/** The text and the look of each button. A row that the user can add has "Change" and not "Type title". */
function actions(row: ScanRow, v: RowView): string {
  const acts = rowActs(row, v);
  const ready = row.state === 'ready';
  const looks: Record<Exclude<RowAct, 'remove'>, [string, ('primary' | 'tonal')?]> = {
    'drop-local': ['action.remove'], 'send-local': ['action.try_again', 'tonal'], phone: ['action.read_on_phone'], 'back-side': ['action.add_back'],
    undo: ['action.remove', 'tonal'], stop: ['action.stop'], type: [ready ? 'action.change' : 'action.type_title'],
    again: ready ? ['action.read_with_ai'] : ['action.try_again', 'tonal'], newest: ['action.show_newest', 'tonal'],
    compare: ['action.compare', 'primary'], confirm: ['action.confirm', 'primary'],
  };
  return acts.map((act) => {
    if (act === 'remove') return '';
    const [key, look = 'text'] = looks[act];
    return button(v.say(key), act, look, { id: row.id, ...(act === 'stop' && { request: row.request_id ?? '' }) });
  }).join('');
}

/** The other possible items. 1 tap takes one of them. */
function others(row: ScanRow, say: Say): string {
  const list = row.state === 'ready' && !row.searching ? (row.choices ?? []).slice(1, 4) : [];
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
  const remove = !rowActs(row, v).includes('remove') ? '' : `<button type="button" class="hks-x" data-act="remove" data-id="${esc(row.id)}" aria-label="${esc(`${say('action.remove')}: ${title}`)}">${ICONS.remove}</button>`;
  const body = v.typing ? titleForm(say, row.id, text(row.choices?.[0]?.title ?? row.fields.title)) : `${others(row, say)}<div class="hks-acts">${actions(row, v)}</div>`;
  return `<li class="hks-row ${row.state}" data-row="${esc(row.id)}" tabindex="-1">${image}<div class="hks-main"><b>${esc(title)}</b><small data-sub></small>${tag(row, v)}</div>${remove}${home}${body}</li>`;
}
