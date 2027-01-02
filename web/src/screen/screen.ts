// The scan screen: the reader, the camera, the list of results and the summary.
//
// A companion makes 1 of these, puts `element` on its page and calls `update` for each new
// state. The element can move to another place on the page during the scan.

import { Camera, camLogLines, type StartResult } from '../camera';
import { canReadText } from '../ocr-client';
import { visiblePart } from '../picture';
import type { Side } from '../types';
import { Eye, readPhotos, type Seen, type Shot, type TextReader } from './eye';
import { ICONS, button, choices, esc } from './html';
import { RowList, focused, sameControl, type ListRow } from './list';
import { rowHtml, rowTitle, subText, titleForm, type RowView } from './rows';
import * as rules from './rules';
import { addedHtml, summaryFoot, summaryHead, summaryOf, type Filter } from './summary';
import type { ScanCommand, ScanHost, ScanReader, ScanRow, ScanState } from './types';

export interface ScanParts {
  startReader(): Promise<TextReader>;
  canRead(): boolean;
  newId(): string;
}

/** `crypto.randomUUID` needs HTTPS, and a user can also scan nothing and type a title. */
function newId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const PARTS: ScanParts = {
  startReader: async () => (await import('../start-ocr')).startOcr(),
  canRead: canReadText,
  newId,
};

const readerKey = ({ ai, name, pictures, problem }: ScanReader): string => JSON.stringify([ai, name, pictures, problem]);

const SHELL = `<div class="hks-head"></div>
<div class="hks-who" role="status"></div>
<div class="hks-cols">
  <div class="hks-left">
    <div class="hks-cam"><div class="hks-video"></div><div class="hks-guide"></div><div class="hks-spines"></div><span class="hks-chip" hidden></span><div class="hks-over"></div></div>
    <div class="hks-shot"></div>
    <div class="hks-manual"></div>
    <div class="hks-report" hidden><div class="hks-copy"></div><pre class="hks-debug"></pre></div>
  </div>
  <div class="hks-right"><div class="hks-sum"></div><p class="hks-say" role="status" aria-live="polite"></p><ul class="hks-list" tabindex="-1"></ul></div>
</div>
<div class="hks-foot"></div>`;

export class ScanScreen {
  readonly element = document.createElement('section');
  private readonly parts: ScanParts;
  private readonly camera: Camera;
  private readonly eye: Eye;
  private readonly list: RowList;
  private since = Date.now();
  private view: 'camera' | 'summary' = 'camera';
  private filter: Filter = 'all';
  private cameraResult: StartResult | 'opening' = 'opening';
  private reading: rules.ReaderState = { at: 'off', again: false };
  /** What the user wants, while the companion saves it. */
  private wantAuto: boolean | null = null;
  private failedPhotos = new Set<string>();
  private error = false;
  private locals: rules.Locals = new Map();
  /** The address of each stored photo. It is empty while it loads. */
  private readonly photos = new Map<string, string>();
  /** The rows with an open command. A second tap does nothing. */
  private readonly busy = new Set<string>();
  private readonly phoneBusy = new Set<string>();
  /** The phone reads 1 row at a time. */
  private phoneLine: Promise<void> = Promise.resolve();
  private typing: string | null = null;
  private aim: rules.Aim;
  private taking = false;
  /** The questions that are open, and if the companion shows something else. */
  private asking = 0;
  private held = false;
  private light = false;
  private clock: ReturnType<typeof setInterval> | undefined;
  private closed = false;

  constructor(
    private readonly host: ScanHost,
    private state: ScanState,
    parts: Partial<ScanParts> = {},
  ) {
    this.parts = { ...PARTS, ...parts };
    this.element.className = 'hks';
    this.element.innerHTML = SHELL;
    this.list = new RowList(this.part('list'));
    this.eye = new Eye(() => ({ width: this.part('cam').clientWidth, height: this.part('cam').clientHeight }), {
      shot: (shot) => void this.add(shot, true),
      seen: (seen) => this.showSeen(seen),
      lost: () => this.readerLost(),
    });
    this.eye.visible = () => this.element.isConnected && (this.part('cam').checkVisibility?.() ?? true);
    this.aim = { side: this.eye.side, back: null };
    this.camera = new Camera((video) => this.eye.frame(video), 180, () => this.render());
    this.part('video').append(this.camera.video);
    this.element.addEventListener('click', (event) => void this.click(event));
    this.element.addEventListener('submit', (event) => void this.submit(event));
  }

  /** Open the camera and load the text reader. */
  async open(): Promise<void> {
    this.clock = setInterval(() => this.tick(), 1000);
    this.render();
    await Promise.all([this.openCamera(), this.loadReader()]);
  }

  /** The companion has a new state. */
  update(state: ScanState): void {
    if (readerKey(state.reader) !== readerKey(this.state.reader)) this.eye.reset();
    this.state = state;
    this.since = Date.now();
    for (const file of this.failedPhotos) this.photos.delete(file);
    this.failedPhotos.clear();
    this.setLocals(rules.drop(this.locals, state.rows.map((row) => row.id)));
    const { back } = this.aim;
    if (back && !state.rows.some((r) => r.id === back.id)) this.turn(rules.endBack(this.aim, false));
    this.render();
  }

  /** The companion shows something in front of the scan, so the camera takes nothing. */
  pause(on: boolean): void {
    this.held = on;
    this.render();
  }

  close(): void {
    this.closed = true;
    clearInterval(this.clock);
    this.camera.stop();
    this.eye.close();
    this.setLocals(new Map());
    this.element.remove();
  }

  // ── The camera ──

  private async openCamera(): Promise<void> {
    this.cameraResult = 'opening';
    this.light = false;
    const result = await this.camera.start();
    if (result === 'ok') await this.camera.resume();
    this.cameraResult = result;
    this.render();
  }

  private readerLost(): void {
    if (!this.closed) void this.runReader(rules.readerLost(this.reading));
  }

  private loadReader(): Promise<void> {
    return this.runReader(rules.startReader(this.reading, this.parts.canRead()));
  }

  private async runReader({ reader: next, start }: rules.ReaderTurn): Promise<void> {
    this.reading = next;
    this.render();
    if (!start) return;
    try {
      const reader = await this.parts.startReader();
      if (this.closed) return reader.close();
      this.eye.reader = reader;
      this.reading = rules.readerStarted(this.reading, true);
    } catch {
      this.reading = rules.readerStarted(this.reading, false);
    }
    this.render();
  }

  /** True if a picture can be used now. */
  private canTake(): boolean {
    const camera = this.cameraResult === 'ok' && !this.camera.stalled();
    return rules.canTake({ camera, taking: this.taking, reader: this.state.reader, text: this.reading.at });
  }

  private async take(): Promise<void> {
    if (!this.canTake()) return;
    this.taking = true;
    this.render();
    const { back } = this.aim;
    const before = readerKey(this.state.reader);
    try {
      const shot = await this.eye.take(this.camera.video);
      if (this.closed || !shot) return;
      const changed = readerKey(this.state.reader) !== before;
      if (!back) void this.add(shot, false, changed);
      else if (this.aim.back === back) this.addBack(back.id, shot, changed);
    } catch {
      this.tell(this.host.say('camera.stopped'));
    } finally {
      this.taking = false;
      this.render();
    }
  }

  private async add({ side, photo, text, titles }: Shot, auto: boolean, changed = false): Promise<void> {
    const { say } = this.host;
    const id = this.parts.newId();
    this.tell(say(changed ? 'row.reader_changed' : 'scan.taken', { title: titles[0] ?? say('row.new') }));
    await this.sendNew({ do: 'add', id, auto, side, photo, text, titles }, URL.createObjectURL(photo), changed);
  }

  /** The photo stays in the list until the companion has it. */
  private addBack(id: string, { photo, text, titles }: Shot, changed: boolean): void {
    void this.sendNew({ do: 'add_photo', id, photo_id: this.parts.newId(), side: 'back', photo, text, titles }, URL.createObjectURL(photo), changed);
    this.turn(rules.endBack(this.aim, false));
  }

  /** Look at the side of `aim`, and tell the companion. */
  private turn({ aim, send }: rules.Turn): void {
    if (aim === this.aim) return;
    this.aim = aim;
    this.eye.side = aim.side;
    for (const command of send) void this.send(command);
  }

  private async sendNew(command: rules.NewScan, photo: string, changed = false): Promise<void> {
    const id = rules.localId(command);
    this.setLocals(rules.keep(this.locals, command, photo, changed ? 'changed' : 'saving'));
    this.render();
    if (changed) return;
    // It has its own key, because the row can already have buttons before this ends.
    const ok = await this.send(command, `new:${id}`);
    this.setLocals(rules.sent(this.locals, id, ok));
    this.render();
  }

  /** Free the pictures of the scans that are gone. */
  private setLocals(next: rules.Locals): void {
    for (const [id, { photo }] of this.locals) if (photo && !next.has(id)) URL.revokeObjectURL(photo);
    this.locals = next;
  }

  /** True if the companion did it. A second command for the same row waits for a new tap. */
  private async send(command: ScanCommand, id = ''): Promise<boolean> {
    if (id && this.busy.has(id)) return false;
    this.busy.add(id);
    try {
      await this.host.send(command);
      if (this.error) this.tell('');
      return true;
    } catch (err) {
      this.tell((err as Error | undefined)?.message || this.host.say('error.not_saved'), true);
      return false;
    } finally {
      this.busy.delete(id);
    }
  }

  // ── What the user taps ──

  private async click(event: Event): Promise<void> {
    const target = event.target as Element;
    const cam = target.closest('.hks-spines');
    const hit = target.closest<HTMLElement>('[data-act]');
    if (cam && this.eye.side === 'spine') return this.tapSpine(event as MouseEvent, cam, hit);
    if (!hit || hit.getAttribute('aria-disabled') === 'true') return;
    const { act = '', id = '', value = '' } = hit.dataset;
    const row = this.state.rows.find((r) => r.id === id);
    await this.screenAct(act, value);
    if (id) await this.rowAct(act, id, row, hit.dataset);
    this.render();
  }

  private tapSpine(event: MouseEvent, cam: Element, hit: HTMLElement | null): void {
    // A tap with the keyboard has no place, so it is the middle of the spine.
    const box = (event.detail || !hit ? cam : hit).getBoundingClientRect();
    const all = cam.getBoundingClientRect();
    const [x, y] = event.detail ? [event.clientX, event.clientY] : [box.left + box.width / 2, box.top + box.height / 2];
    this.eye.lookAt((x - all.left) / (all.width || 1), (y - all.top) / (all.height || 1));
    this.drawGuide();
  }

  private async screenAct(act: string, value: string): Promise<void> {
    if (act === 'take') await this.take();
    else if (act === 'side') {
      this.turn(rules.pickSide(this.aim, value as Side));
    } else if (act === 'auto') await this.setAuto(!this.auto);
    else if (act === 'restart') await this.openCamera();
    else if (act === 'light') {
      const on = !this.light;
      this.light = await this.camera.setTorch(on).then(() => on, () => false);
    } else if (act === 'start-reader') await this.loadReader();
    else if (act === 'use-phone') await this.send({ do: 'use_phone' });
    else if (act === 'back-cancel') this.turn(rules.endBack(this.aim, true));
    else if (act === 'type-new') this.type('');
    else if (act === 'type-cancel') this.typing = null;
    else if (act === 'summary') this.show('summary');
    else if (act === 'more') this.show('camera');
    else if (act === 'filter') this.filter = value as Filter;
    else if (act === 'copy-debug') await navigator.clipboard?.writeText(this.debugText()).catch(() => undefined);
    else if (act === 'leave' && (await this.mayLeave())) this.host.back();
    else if (act === 'finish' && (await this.mayLeave())) this.host.done();
  }

  private async rowAct(act: string, id: string, row: ScanRow | undefined, data: DOMStringMap): Promise<void> {
    const { host } = this;
    const sure = (): Promise<boolean> => this.ask(host.say('remove.title'), host.say('remove.body'));
    if (act === 'undo') await this.send({ do: 'remove', id }, id);
    else if (act === 'remove') {
      if (await sure()) await this.send({ do: 'remove', id }, id);
    } else if (act === 'confirm') await this.send({ do: 'confirm', id, choice: row?.choices?.[0]?.id ?? null }, id);
    else if (act === 'choose') await this.send({ do: 'confirm', id, choice: data.choice ?? null }, id);
    else if (act === 'stop') await this.send({ do: 'stop', id, request_id: data.request ?? '' }, id);
    else if (act === 'again') await this.send({ do: 'try_again', id }, id);
    else if (act === 'newest') await this.send({ do: 'show_newest', id }, id);
    else if (act === 'phone' && row) await this.readOnPhone(row);
    else if (act === 'type') this.type(id);
    else if (act === 'compare') host.compare?.(id);
    else if (act === 'back-side') this.startBack(id);
    else if (act === 'drop-local') {
      if (await sure()) this.setLocals(rules.drop(this.locals, [id]));
    } else if (act === 'send-local') {
      const local = rules.toSend(this.locals, id);
      if (local) await this.sendNew(local.command, local.photo);
    }
  }

  private async submit(event: Event): Promise<void> {
    event.preventDefault();
    const form = event.target as HTMLFormElement;
    const title = String(new FormData(form).get('title') ?? '').trim();
    if (!title) return;
    const { id = '' } = form.dataset;
    if (!id) {
      this.typing = null;
      return this.sendNew({ do: 'add_title', id: this.parts.newId(), title }, '');
    }
    if (await this.send({ do: 'set_title', id, title }, id)) this.typing = null;
    this.render();
  }

  private async setAuto(on: boolean): Promise<void> {
    if (this.busy.has('auto')) return;
    // It counts at once, because the next automatic picture can come in a second.
    this.wantAuto = on;
    this.render();
    if (await this.send({ do: 'auto', on }, 'auto')) this.state = { ...this.state, auto: on };
    this.wantAuto = null;
  }

  private get auto(): boolean {
    return this.wantAuto ?? this.state.auto;
  }

  private type(id: string): void {
    this.typing = id;
    this.render();
    const where = id ? [...this.part('list').children].find((li) => (li as HTMLElement).dataset.row === id) : this.part('manual');
    where?.querySelector('input')?.focus();
  }

  private startBack(id: string): void {
    this.turn(rules.startBack(this.aim, id));
    if (this.view !== 'camera') this.show('camera');
  }

  private show(view: 'camera' | 'summary'): void {
    this.view = view;
    this.typing = null;
    this.tell('');
    if (view === 'summary') this.turn(rules.endBack(this.aim, true));
    this.render();
    this.part('head').querySelector('span')?.focus();
  }

  /** A scan that is only on this page is lost when the user leaves. */
  private async mayLeave(): Promise<boolean> {
    const { say } = this.host;
    const n = rules.lostIfLeft(this.locals, this.taking);
    return !n || this.ask(say('leave.title'), say('leave.body', { n }));
  }

  /** Ask the user. The camera takes nothing behind the question. */
  private async ask(title: string, body: string): Promise<boolean> {
    this.asking++;
    this.render();
    try {
      return await this.host.confirm(title, body);
    } finally {
      this.asking--;
    }
  }

  private async readOnPhone(row: ScanRow): Promise<void> {
    if (this.phoneBusy.has(row.id)) return;
    if (!this.eye.reader) return this.tell(this.readerHint());
    this.phoneBusy.add(row.id);
    const before = this.phoneLine;
    let done = (): void => undefined;
    this.phoneLine = new Promise((resolve) => (done = resolve));
    this.render();
    try {
      await before;
      const photos = await Promise.all(row.photos.map(async ({ file, side }) => ({ side, photo: await this.download(file) })));
      const { texts, titles } = await readPhotos((image, options) => this.eye.read(image, options), photos);
      if (!this.closed) await this.send({ do: 'phone_result', id: row.id, texts, titles }, row.id);
    } catch {
      this.tell(this.host.say('error.photo'), true);
    } finally {
      done();
      this.phoneBusy.delete(row.id);
    }
  }

  private async download(file: string): Promise<Blob> {
    const response = await fetch(await this.host.photo(file));
    if (!response.ok) throw new Error(String(response.status));
    return response.blob();
  }

  // ── What the user sees ──

  private part(name: string): HTMLElement {
    return this.element.querySelector(`.hks-${name}`) as HTMLElement;
  }

  /** Put HTML in a part, if it changed. The same button keeps the focus. */
  private put(name: string, html: string): void {
    const part = this.part(name) as HTMLElement & { shown?: string };
    if (part.shown === html) return;
    const active = focused(part);
    part.shown = html;
    part.innerHTML = html;
    if (active) (sameControl(active, part) ?? part.querySelector<HTMLElement>('[data-act]'))?.focus({ preventScroll: true });
  }

  private tell(text: string, error = false): void {
    this.error = error;
    this.part('say').textContent = text;
  }

  private tick(): void {
    this.renderList();
    if (this.host.debug) this.part('debug').textContent = this.debugText();
  }

  private render(): void {
    if (this.closed) return;
    const { say } = this.host;
    const camera = this.view === 'camera';
    const { reader } = this.state;
    this.eye.auto = this.auto;
    this.eye.paused = rules.mustPause({ summary: !camera, typing: this.typing === '', asking: !!this.asking, held: this.held, reader });
    this.element.dataset.view = this.view;
    this.put('head', `<button type="button" class="hks-x" data-act="${camera ? 'leave' : 'more'}" aria-label="${esc(say('action.back'))}">${ICONS.back}</button><span tabindex="-1">${esc(camera ? this.state.place : say('summary.title'))}</span>`);
    this.put('who', this.readerHtml(reader));
    this.renderCamera();
    this.put('manual', this.typing === '' ? titleForm(say, '', '') : button(say('action.type_title'), 'type-new', 'text'));
    this.put('sum', camera ? '' : summaryHead(this.state, this.filter, say));
    this.put('foot', camera ? `<span>${esc(say('scan.added_count', { n: this.state.added.length }))}</span>${button(say('action.done'), 'summary', 'primary')}` : summaryFoot(say));
    this.part('report').hidden = !this.host.debug;
    this.put('copy', this.host.debug ? button(say('action.copy_report'), 'copy-debug') : '');
    this.renderList();
  }

  private readerHtml(reader: ScanReader): string {
    const { say } = this.host;
    if (reader.problem) {
      return `<div class="hks-reader bad"><div><b>${esc(say(`note.${reader.problem}`))}</b><span>${esc(say('problem.hint'))}</span>${button(say('action.use_phone'), 'use-phone', 'primary')}</div></div>`;
    }
    const title = reader.ai ? say('reader.ai', { name: reader.name }) : say('reader.phone');
    const sub = say(reader.ai ? (reader.pictures ? 'reader.ai_photos' : 'reader.ai_text') : 'reader.phone_sub');
    return `<div class="hks-reader ${reader.ai ? 'ai' : 'phone'}">${reader.ai ? ICONS.ai : ICONS.phone}<div><b>${esc(title)}</b><span>${esc(sub)}</span></div></div>`;
  }

  private renderCamera(): void {
    const { say } = this.host;
    const result = this.cameraResult;
    const stopped = result === 'stopped' || (result === 'ok' && this.camera.stalled());
    let over = '';
    if (stopped) over = `<button type="button" class="hks-restart" data-act="restart">${esc(say('camera.stopped'))}</button>`;
    else if (result !== 'ok' && result !== 'opening') {
      over = `<p class="hks-msg">${esc(say(`camera.${result}`))}</p>${result === 'busy' || result === 'denied' ? button(say('action.try_again'), 'restart') : ''}`;
    } else if (result === 'ok' && this.camera.torchSupported()) {
      over = `<button type="button" class="hks-x hks-light" data-act="light" aria-pressed="${this.light}" aria-label="${esc(say('camera.light'))}">${ICONS.light}</button>`;
    }
    this.put('over', over);
    this.drawGuide();
    const row = this.state.rows.find((r) => r.id === this.aim.back?.id);
    const auto = `<button type="button" role="switch" class="hks-switch" data-act="auto" aria-checked="${this.auto}"><i></i>${esc(say('scan.auto'))}</button>`;
    const sides: Array<[string, string]> = [['cover', say('scan.cover')], ['spine', say('scan.spine')]];
    const first = this.aim.back ? button(say('action.cancel'), 'back-cancel', 'text') : choices('side', say('scan.side'), this.aim.side, sides);
    const take = `<button type="button" class="hks-take" data-act="take" aria-label="${esc(say('action.take'))}"${this.canTake() ? '' : ' aria-disabled="true"'}></button>`;
    const again = this.reading.at === 'stopped' ? button(say('action.start_reader'), 'start-reader') : '';
    this.put('shot', `<div class="hks-line">${first}${take}${this.aim.back ? '<span></span>' : auto}</div><p>${esc(this.hint(row))}</p>${again}`);
  }

  private hint(row: ScanRow | undefined): string {
    const { say } = this.host;
    if (this.state.reader.problem) return '';
    if (this.aim.back) return say('scan.back_hint', { title: row ? rowTitle(say, row) : say('row.new') });
    if (this.reading.at !== 'ready') return this.readerHint();
    const hint = say(this.auto ? 'scan.auto_hint' : 'scan.button_hint');
    return this.eye.side === 'spine' ? `${hint} ${say('scan.tap_spine')}` : hint;
  }

  private readerHint(): string {
    const key = { off: 'scan.loading', loading: 'scan.loading', stopped: 'scan.reader_stopped', none: 'scan.no_reader', ready: '' }[this.reading.at];
    return this.host.say(key);
  }

  /** The frame on the camera picture, if no spine with text has a frame of its own. */
  private drawGuide(): void {
    const guide = this.part('guide');
    const { videoWidth, videoHeight } = this.camera.video;
    guide.hidden = !videoWidth || this.part('spines').children.length > 0;
    if (guide.hidden) return;
    const { clientWidth, clientHeight } = this.part('cam');
    const all = visiblePart(videoWidth, videoHeight, clientWidth, clientHeight);
    const cut = this.eye.guide(all.w, all.h);
    place(guide, { x: cut.x / all.w, y: cut.y / all.h, w: cut.w / all.w, h: cut.h / all.h });
  }

  private showSeen({ items, picked, title }: Seen): void {
    const { say } = this.host;
    const spines = this.part('spines');
    while (spines.children.length > items.length) spines.lastElementChild?.remove();
    items.forEach((cut, i) => {
      const spine = (spines.children[i] as HTMLElement | undefined) ?? spines.appendChild(document.createElement('button'));
      spine.setAttribute('type', 'button');
      spine.dataset.act = 'spine';
      spine.setAttribute('aria-pressed', String(i === picked));
      spine.setAttribute('aria-label', say('scan.pick', { n: i + 1 }));
      place(spine, cut);
    });
    const chip = this.part('chip');
    chip.hidden = !title;
    chip.textContent = title;
    this.drawGuide();
  }

  private renderList(): void {
    if (this.closed) return;
    const { say } = this.host;
    const since = (Date.now() - this.since) / 1000;
    const view = (row: ScanRow): RowView => ({
      say, since, reader: this.state.reader, photo: this.photo(row), typing: this.typing === row.id, phoneBusy: this.phoneBusy.has(row.id),
    });
    const show = (row: ScanRow, v = view(row)): ListRow => ({ key: row.id, html: rowHtml(row, v), sub: subText(row, v) });
    const locals = [...this.locals.values()].map(({ command, photo, state }) => {
      const parent = this.state.rows.find((r) => r.id === command.id);
      const title = command.do === 'add_photo'
        ? say('row.back_of', { title: parent ? rowTitle(say, parent) : say('row.new') })
        : command.do === 'add_title' ? command.title : (command.titles[0] ?? '');
      const row = { ...EMPTY_ROW, id: rules.localId(command), fields: { title } };
      return show(row, { ...view(row), photo, local: state });
    });
    if (this.view === 'camera') {
      this.list.show(rules.newestFirst(this.state.rows.map((r) => show(r)), locals));
      return;
    }
    const { open, added } = summaryOf(this.state, this.filter);
    const done = added.map((a) => ({ key: `added:${a.id}`, html: addedHtml(a, say, this.stored(a.file)) }));
    const rows = [...locals, ...open.map((r) => show(r)), ...done];
    this.list.show(rows.length ? rows : [{ key: 'nothing', html: `<li class="hks-none">${esc(say('summary.nothing'))}</li>` }]);
  }

  private photo(row: ScanRow): string {
    return this.stored(row.photos[0]?.file ?? '');
  }

  private stored(file: string): string {
    const known = this.photos.get(file);
    if (known !== undefined || !file) return known ?? '';
    this.photos.set(file, '');
    this.host.photo(file).then(
      (url) => {
        this.photos.set(file, url);
        this.renderList();
      },
      // The next state tries it again.
      () => this.failedPhotos.add(file),
    );
    return '';
  }

  private debugText(): string {
    return [...this.camera.debugLines(), `reader: ${this.reading.at}`, ...camLogLines()].join('\n');
  }
}

const EMPTY_ROW: ScanRow = {
  id: '', state: 'waiting', note: '', photos: [], fields: {}, certainty: 0, by: '', reader_name: '',
  other_home: '', item_id: null, request_id: null, passed: null, left: null, hold: 0, later: 0,
};

/** Put an element on a part of the camera picture, from 0 to 1. */
function place(element: HTMLElement, { x, y, w, h }: { x: number; y: number; w: number; h: number }): void {
  const style = { left: x, top: y, width: w, height: h };
  for (const [name, part] of Object.entries(style)) element.style.setProperty(name, `${(part * 100).toFixed(2)}%`);
}
