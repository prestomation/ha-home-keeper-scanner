// The summary at the end of a scan. Pure functions.

import { button, choices, esc } from './html';
import { isUnsure } from './rows';
import type { Say, ScanAdded, ScanRow, ScanState } from './types';

export type Filter = 'all' | 'not_sure' | 'phone';

/** A row that waits for the AI has no result, so nothing is to do for it now. */
const isOpen = (row: ScanRow): boolean => row.state === 'ready' || row.state === 'failed';

/**
 * The rows and the added items of a filter, each with the least sure first. The rows that
 * wait for the AI come after the rows that the user can confirm.
 */
export function summaryOf(state: ScanState, filter: Filter): { open: ScanRow[]; added: ScanAdded[] } {
  const keep = (row: ScanRow | ScanAdded): boolean => {
    if (filter === 'all') return true;
    if (filter === 'phone') return row.by === 'phone';
    // A title that the user typed for the whole scan has no reader, so it is sure.
    return 'state' in row ? isOpen(row) && isUnsure(row) : !!row.by && isUnsure(row);
  };
  const sort = <T extends { certainty: number }>(list: T[]): T[] => [...list].sort((a, b) => a.certainty - b.certainty);
  const rows = state.rows.filter(keep);
  return { open: [...sort(rows.filter(isOpen)), ...rows.filter((r) => !isOpen(r))], added: sort(state.added.filter(keep)) };
}

export function addedHtml(item: ScanAdded, say: Say, photo?: string): string {
  const image = photo ? `<img src="${esc(photo)}" alt="">` : '<span class="hks-blank" aria-hidden="true"></span>';
  const by = item.by === 'ai' ? say('row.by_ai', { name: item.reader_name }) : item.by ? say('row.by_phone') : '';
  const [key, look] = item.by && isUnsure(item) ? ['row.not_sure', 'warn'] : ['row.added', 'ok'];
  const sub = [item.sub, by].filter(Boolean).join(' · ');
  return `<li class="hks-row" data-row="added:${esc(item.id)}" tabindex="-1">${image}<div class="hks-main"><b>${esc(item.title)}</b><small>${esc(sub)}</small><span class="hks-tag ${look}">${esc(say(key))}</span></div></li>`;
}

/** The top of the summary: the 2 numbers and the filter. The list comes after it. */
export function summaryHead(state: ScanState, filter: Filter, say: Say): string {
  const count = (n: number, key: string): string => `<div><b>${n}</b>${esc(say(key, { n }))}</div>`;
  const filters: Array<[Filter, string]> = [
    ['all', say('summary.all')],
    ['not_sure', say('summary.not_sure')],
    ['phone', say('summary.phone')],
  ];
  return `<div class="hks-counts">${count(state.added.length, 'summary.added')}${count(state.rows.length, 'summary.open')}</div>${choices('filter', say('summary.title'), filter, filters)}`;
}

export function summaryFoot(say: Say): string {
  return button(say('action.more'), 'more') + button(say('action.done'), 'finish', 'primary');
}
