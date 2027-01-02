// Shows a new reading next to the values of an item. The user accepts all or some fields.
//
// `scanner_kit/proposal.py` finds the differences and applies the choice.

import { button, esc } from './html';
import type { FieldValue, Say } from './types';

export interface Difference {
  field: string;
  old: FieldValue;
  new: FieldValue;
  by_hand: boolean;
  selected: boolean;
}

export interface CompareOptions {
  say: Say;
  differences: Difference[];
  /** The name of the AI, or empty for the phone. */
  name: string;
  /** The text for a value, such as "Blu-ray" for `bluray`. */
  text?(field: string, value: FieldValue): string;
  /** An empty list keeps the old values. It rejects if it was not saved. */
  done(fields: string[]): Promise<void>;
}

const PAIR = ['kind', 'label'];
/** The fields that the user takes at the same time. A label says what an item of the kind "other" is. */
const together = (field: string): string[] => (PAIR.includes(field) ? PAIR : [field]);

export class CompareView {
  readonly element = document.createElement('section');
  private readonly on: Set<string>;
  private busy = false;

  constructor(private readonly options: CompareOptions) {
    const on = options.differences.filter((d) => d.selected).map((d) => d.field);
    this.on = new Set(on.filter((field) => options.differences.every((d) => d.selected || !together(field).includes(d.field))));
    this.element.className = 'hks hks-compare';
    this.element.addEventListener('change', (event) => {
      const box = event.target as HTMLInputElement;
      for (const name of together(box.name)) {
        const other = this.element.querySelector<HTMLInputElement>(`input[name="${name}"]`);
        if (!other) continue;
        other.checked = box.checked;
        this.on[box.checked ? 'add' : 'delete'](name);
      }
      this.foot();
    });
    this.element.addEventListener('click', (event) => {
      const act = (event.target as Element).closest<HTMLElement>('[data-act]')?.dataset.act;
      if (act === 'use') void this.finish(options.differences.map((d) => d.field).filter((f) => this.on.has(f)));
      else if (act === 'keep') void this.finish([]);
    });
    this.render();
  }

  private async finish(fields: string[]): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    const message = this.element.querySelector('.hks-say') as HTMLElement;
    message.textContent = '';
    try {
      await this.options.done(fields);
    } catch (err) {
      message.textContent = (err as Error | undefined)?.message || this.options.say('error.not_saved');
    } finally {
      this.busy = false;
    }
  }

  private render(): void {
    const { say, differences, name } = this.options;
    const who = name ? say('compare.new', { name }) : say('compare.new_phone');
    const table = `<table><thead><tr><th></th><th scope="col">${esc(say('compare.now'))}</th><th scope="col">${esc(who)}</th></tr></thead><tbody>${differences.map((d) => this.row(d)).join('')}</tbody></table>`;
    this.element.innerHTML = `<h2>${esc(say('compare.title'))}</h2>${differences.length ? table : `<p>${esc(say('compare.same'))}</p>`}<p class="hks-say" role="status" aria-live="polite"></p><div class="hks-foot"></div>`;
    this.foot();
  }

  private row({ field, old, new: value, by_hand }: Difference): string {
    const { say, text } = this.options;
    const show = (v: FieldValue): string => (v === null || v === '' || v === undefined ? say('compare.empty') : (text?.(field, v) ?? String(v)));
    const label = say(`field.${field}`);
    const typed = by_hand ? `<small class="hks-hand">${esc(say('compare.by_hand'))}</small>` : '';
    return `<tr><td><input type="checkbox" name="${esc(field)}" aria-label="${esc(`${label}: ${show(value)}`)}"${this.on.has(field) ? ' checked' : ''}></td><td><small>${esc(label)}</small>${esc(show(old))}${typed}</td><td><small>&nbsp;</small><b>${esc(show(value))}</b></td></tr>`;
  }

  private foot(): void {
    const { say, differences } = this.options;
    const n = this.on.size;
    const use = button(say('action.use_fields', { n }), 'use', 'primary');
    const foot = this.element.querySelector('.hks-foot') as HTMLElement;
    foot.innerHTML = button(say('action.keep_old'), 'keep', 'text') + (differences.length ? (n ? use : use.replace('<button', '<button disabled')) : '');
  }
}
