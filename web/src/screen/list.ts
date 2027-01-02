// Puts rows in a list, and changes only the rows that are different.

/** A row: a fixed key, its HTML, and the small text that can change each second. */
export interface ListRow {
  key: string;
  html: string;
  sub?: string;
}

/** The element with the focus, also in a shadow root. */
export function focused(root: HTMLElement): HTMLElement | null {
  const active = (root.getRootNode() as Document | ShadowRoot).activeElement;
  return active && root.contains(active) ? (active as HTMLElement) : null;
}

/** The button or field in `scope` that does the same as `old`, which is no longer there. */
export function sameControl(old: HTMLElement, scope: HTMLElement): HTMLElement | null {
  const { act, id, value, choice } = old.dataset;
  if (!act) return old.matches('input, select') ? scope.querySelector<HTMLElement>('input, select') : null;
  return [...scope.querySelectorAll<HTMLElement>('[data-act]')]
    .find(({ dataset: d }) => d.act === act && d.id === id && d.value === value && d.choice === choice) ?? null;
}

/**
 * Keeps the element of a row that did not change, so the focus and a typed text stay. In
 * a row that did change, the same button or field gets the focus again, or else the row. If
 * the row with the focus is gone, the next one gets it.
 */
export class RowList {
  private readonly shown = new Map<string, { html: string; element: HTMLElement }>();

  constructor(private readonly root: HTMLElement) {}

  show(rows: ListRow[]): void {
    const active = focused(this.root);
    const at = active ? [...this.root.children].findIndex((c) => c.contains(active)) : -1;
    const keys = new Set(rows.map((r) => r.key));
    for (const [key, { element }] of this.shown) {
      if (keys.has(key)) continue;
      element.remove();
      this.shown.delete(key);
    }
    rows.forEach(({ key, html, sub }, i) => {
      const old = this.shown.get(key);
      let element = old?.element;
      if (!element || old?.html !== html) {
        element = this.make(html);
        if (old) this.replace(old.element, element);
        this.shown.set(key, { html, element });
      }
      if (this.root.children[i] !== element) this.root.insertBefore(element, this.root.children[i] ?? null);
      const small = element.querySelector('[data-sub]');
      if (sub !== undefined && small && small.textContent !== sub) small.textContent = sub;
    });
    // A row that moved loses the focus.
    if (!active || focused(this.root)) return;
    const keep = { preventScroll: true };
    if (active.isConnected) active.focus(keep);
    else ((this.root.children[Math.min(at, this.root.children.length - 1)] as HTMLElement | undefined) ?? this.root).focus(keep);
  }

  private make(html: string): HTMLElement {
    const box = document.createElement('template');
    box.innerHTML = html;
    return box.content.firstElementChild as HTMLElement;
  }

  private replace(old: HTMLElement, element: HTMLElement): void {
    const active = focused(old);
    const typed = old.querySelector('input')?.value;
    old.replaceWith(element);
    const input = element.querySelector('input');
    if (input && typed !== undefined) input.value = typed;
    if (active) (sameControl(active, element) ?? element).focus({ preventScroll: true });
  }
}
