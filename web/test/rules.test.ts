import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import * as rules from '../src/screen/rules';
import type { ScanCommand, ScanReader, ScanRow } from '../src/screen/types';
import type { Side } from '../src/types';

const PHONE: ScanReader = { ai: false, name: '', pictures: false, problem: '', why: '' };
const command = (id: string, back = false): rules.NewScan => (back
  ? { do: 'add_photo', id: 'row', photo_id: id, side: 'back', photo: new Blob(), text: '', titles: [] }
  : { do: 'add_title', id, title: id });

describe('the scans that are not saved', () => {
  /** The model: a scan is here from its first command until somebody else has it or the user drops it. */
  class Model {
    here = new Map<string, rules.Local['state']>();
    order: string[] = [];
  }
  interface Real { locals: rules.Locals }
  const check = (m: Model, r: Real): void => {
    expect([...r.locals].map(([id, l]) => [id, l.state])).toEqual(m.order.filter((id) => m.here.has(id)).map((id) => [id, m.here.get(id)]));
  };
  const key = fc.record({ n: fc.nat(3), back: fc.boolean() });
  const name = ({ n, back }: { n: number; back: boolean }): string => (back ? `back:${n}` : `${n}`);
  type Step = fc.Command<Model, Real>;
  const step = (text: string, can: (m: Model) => boolean, run: (m: Model, r: Real) => void): Step => ({
    check: can, run: (m, r) => { run(m, r); check(m, r); }, toString: () => text,
  });
  const steps = [
    fc.tuple(key, fc.boolean()).map(([k, changed]) => step(`new ${name(k)} ${changed}`, (m) => !m.here.has(name(k)), (m, r) => {
      const state = changed ? 'changed' : 'saving';
      r.locals = rules.keep(r.locals, command(`${k.n}`, k.back), 'blob:x', state);
      m.order = [...m.order.filter((id) => id !== name(k)), name(k)];
      m.here.set(name(k), state);
    })),
    fc.tuple(key, fc.boolean()).map(([k, ok]) => step(`sent ${name(k)} ${ok}`, () => true, (m, r) => {
      r.locals = rules.sent(r.locals, name(k), ok);
      if (ok) m.here.delete(name(k));
      else if (m.here.has(name(k))) m.here.set(name(k), 'unsaved');
    })),
    key.map((k) => step(`again ${name(k)}`, () => true, (m, r) => {
      const local = rules.toSend(r.locals, name(k));
      const state = m.here.get(name(k));
      // A scan that is on its way does not go 2 times.
      expect(!!local).toBe(state === 'unsaved' || state === 'changed');
      if (!local) return;
      r.locals = rules.keep(r.locals, local.command, local.photo, 'saving');
      m.here.set(name(k), 'saving');
    })),
    fc.array(key, { maxLength: 2 }).map((ks) => step(`gone ${ks.map(name).join()}`, () => true, (m, r) => {
      r.locals = rules.drop(r.locals, ks.map(name));
      for (const k of ks) m.here.delete(name(k));
    })),
  ];
  it('are never lost, and keep their order', async () => {
    await fc.assert(fc.property(fc.commands(steps, { maxCommands: 40 }), (commands) => {
      fc.modelRun(() => ({ model: new Model(), real: { locals: new Map() } as Real }), commands);
    }), { numRuns: 500 });
  });
  it('are not changed in place', () => {
    const before: rules.Locals = rules.keep(new Map(), command('a'), '', 'saving');
    rules.keep(before, command('b'), '', 'saving');
    rules.drop(before, ['a']);
    rules.sent(before, 'a', false);
    expect([...before.values()].map((l) => l.state)).toEqual(['saving']);
  });
  it('are above the saved ones, the newest first', async () => {
    await fc.assert(fc.property(fc.array(fc.nat()), fc.array(fc.nat()), (rows, locals) => {
      expect(rules.newestFirst(rows, locals)).toEqual([...[...locals].reverse(), ...[...rows].reverse()]);
    }));
  });
});

describe('the back', () => {
  const sides = fc.constantFrom<Side>('cover', 'spine');
  const act = fc.oneof(
    fc.record({ do: fc.constant('start' as const), id: fc.constantFrom('a', 'b') }),
    fc.record({ do: fc.constant('end' as const), tell: fc.boolean() }),
    fc.record({ do: fc.constant('side' as const), side: sides }),
  );
  it('holds 1 row at a time, frees it 1 time, and gives the side back', async () => {
    await fc.assert(fc.property(sides, fc.array(act, { maxLength: 30 }), (first, acts) => {
      let aim: rules.Aim = { side: first, back: null };
      let front = first;
      let held: string | null = null;
      for (const a of acts) {
        const { aim: next, send } = a.do === 'start' ? rules.startBack(aim, a.id) : a.do === 'end' ? rules.endBack(aim, a.tell) : rules.pickSide(aim, a.side);
        const expected: ScanCommand[] = [];
        const wanted = a.do === 'start' ? a.id : null;
        if (held && held !== wanted && (a.do !== 'end' || a.tell)) expected.push({ do: 'wait_for_back', id: held, on: false });
        if (wanted && held !== wanted) expected.push({ do: 'wait_for_back', id: wanted, on: true });
        expect(send).toEqual(expected);
        if (a.do === 'side') front = a.side;
        held = wanted;
        expect(next.back?.id ?? null).toBe(held);
        expect(next.side).toBe(held ? 'back' : front);
        aim = next;
      }
    }), { numRuns: 500 });
  });
});

describe('the text reader', () => {
  const act = fc.constantFrom('tap', 'lost', 'good', 'bad', 'cannot');
  it('is never there 2 times, and starts by itself only 1 time', async () => {
    await fc.assert(fc.property(fc.array(act, { maxLength: 40 }), (acts) => {
      let reader: rules.ReaderState = { at: 'off', again: false };
      let starting = false;
      let running = false;
      let alone = 0;
      for (const a of acts) {
        if (a === 'good' || a === 'bad') {
          if (!starting) continue;
          starting = false;
          running = a === 'good';
          reader = rules.readerStarted(reader, running);
        } else {
          const wasRunning = running;
          if (a === 'lost') running = false;
          // A reader that is gone is not lost again.
          if (a === 'lost' && !wasRunning) expect(rules.readerLost(reader)).toEqual({ reader, start: false });
          const turn = a === 'lost' ? rules.readerLost(reader) : rules.startReader(reader, a !== 'cannot');
          if (a === 'cannot' && (starting || running)) continue;
          reader = turn.reader;
          if (turn.start) {
            expect([starting, running]).toEqual([false, false]);
            starting = true;
            if (a === 'lost') alone++;
          }
        }
        expect(alone).toBeLessThanOrEqual(1);
        expect(reader.at === 'loading').toBe(starting);
        expect(reader.at === 'ready').toBe(running);
      }
    }), { numRuns: 500 });
  });
  it('starts by itself the first time, and then needs a tap', () => {
    const first = rules.readerLost({ at: 'ready', again: false });
    expect(first).toEqual({ reader: { at: 'loading', again: true }, start: true });
    const second = rules.readerLost(rules.readerStarted(first.reader, true));
    expect(second).toEqual({ reader: { at: 'stopped', again: true }, start: false });
    expect(rules.startReader(second.reader, true).start).toBe(true);
    expect(rules.startReader(second.reader, false)).toEqual({ reader: { at: 'none', again: true }, start: false });
  });
});

describe('the reader on the label', () => {
  const some = fc.record({ ai: fc.boolean(), name: fc.constantFrom('', 'A', 'B'), pictures: fc.boolean(), problem: fc.constantFrom('', 'ai_gone'), why: fc.constantFrom('', 'no_ai') });
  it.each(['ai', 'name', 'pictures', 'problem'] as const)('is another one if "%s" changes', async (field) => {
    await fc.assert(fc.property(some, some, (a, b) => {
      const other = { ...a, [field]: b[field] };
      expect(rules.readerKey(a) === rules.readerKey(other)).toBe(a[field] === b[field]);
    }));
  });
  it('is the same with another reason', () => {
    expect(rules.readerKey({ ...PHONE, why: 'no_ai' })).toBe(rules.readerKey(PHONE));
  });
});

describe('the camera', () => {
  const facts = fc.record({
    camera: fc.boolean(), taking: fc.boolean(), text: fc.constantFrom<rules.ReaderState['at']>('off', 'loading', 'ready', 'stopped', 'none'),
    reader: fc.record({ ai: fc.boolean(), pictures: fc.boolean(), problem: fc.constantFrom('', 'ai_gone') }).map((r) => ({ ...PHONE, ...r })),
  });
  it('takes a picture with a tap only if somebody can use it', async () => {
    await fc.assert(fc.property(facts, ({ camera, taking, text, reader }) => {
      const can = rules.canTake({ reader, taking: taking ? { back: null, reader: '', cancelled: false } : null }, camera, text);
      if (!camera || taking || reader.problem) expect(can).toBe(false);
      else if (reader.ai && reader.pictures) expect(can).toBe(true);
      else expect(can).toBe(text !== 'off' && text !== 'loading');
    }));
  });
  it('looks at nothing while the user does something else', () => {
    const none = rules.newFlow(PHONE, [], true, 'spine');
    expect(rules.mustPause(none)).toBe(false);
    for (const one of [{ view: 'summary' as const }, { typing: '' }, { typing: 'a' }, { asking: 1 }, { held: true }, { away: true }, { closed: true }, { reader: { ...PHONE, problem: 'ai_gone' } }]) {
      expect(rules.mustPause({ ...none, ...one }), JSON.stringify(one)).toBe(true);
    }
  });
});

const AI: ScanReader = { ai: true, name: 'Gemma', pictures: true, problem: '', why: '' };
const ROW: ScanRow = {
  id: 'a', state: 'ready', note: '', photos: [{ file: 'a.jpg', side: 'spine' }], fields: {}, certainty: 0.9, by: 'ai', reader_name: '',
  other_home: '', item_id: null, request_id: null, passed: null, left: null, hold: 0, later: 0,
};
const READERS: ScanReader[] = [PHONE, AI, { ...AI, name: 'Other' }, { ...AI, pictures: false }, { ...PHONE, problem: 'ai_gone' }, { ...AI, problem: 'ai_gone' }];

describe('the buttons of a row', () => {
  const rows = fc.record({
    state: fc.constantFrom<ScanRow['state']>('waiting', 'reading', 'ready', 'failed'), hold: fc.constantFrom(0, 5), certainty: fc.constantFrom(0.4, 0.9), note: fc.constantFrom('', 'scan_ai_failed'),
    by: fc.constantFrom<ScanRow['by']>('', 'ai', 'phone'), item_id: fc.constantFrom(null, 'i'), later: fc.nat(1),
    request_id: fc.constantFrom(null, 'q1'), searching: fc.boolean(),
    photos: fc.constantFrom<ScanRow['photos']>([], ROW.photos, [...ROW.photos, { file: 'b.jpg', side: 'back' }]),
  }).map((r) => ({ ...ROW, ...r }));
  const facts = fc.record({ reader: fc.constantFrom(...READERS), since: fc.constantFrom(0, 4, 6), phoneBusy: fc.boolean(), local: fc.constantFrom(undefined, 'saving' as const, 'unsaved' as const, 'changed' as const) });
  it('are only the ones that can work', async () => {
    await fc.assert(fc.property(rows, facts, (row, f) => {
      const acts = rules.rowActs(row, f);
      const ai = f.reader.ai && !f.reader.problem;
      const held = row.state === 'waiting' && row.hold > f.since;
      expect(new Set(acts).size).toBe(acts.length);
      if (f.local) {
        expect(acts).toEqual(f.local === 'saving' ? [] : f.reader.problem ? ['drop-local'] : ['drop-local', 'send-local']);
        return;
      }
      if (row.searching) return void expect(acts).toEqual(['remove']);
      // Nothing goes to an AI by a button if the label does not show one.
      if (!ai) expect(acts).not.toContain('again');
      if (!ai || !f.reader.pictures || row.photos.some((p) => p.side === 'back')) expect(acts).not.toContain('back-side');
      if (!row.photos.length || f.phoneBusy) expect(acts).not.toContain('phone');
      // In the 5 seconds the user can only add to the picture or remove it.
      if (held) expect(acts.filter((a) => a !== 'back-side')).toEqual(f.phoneBusy ? [] : ['undo']);
      expect(acts.includes('remove')).toBe(!held);
      expect(acts.includes('confirm')).toBe(row.state === 'ready' && !row.item_id && !f.phoneBusy);
      expect(acts.includes('compare')).toBe(row.state === 'ready' && !!row.item_id && !f.phoneBusy);
      expect(acts.includes('stop')).toBe(!f.phoneBusy && (row.state === 'reading' || (row.state !== 'waiting' && !!row.request_id)));
      expect(acts.includes('newest')).toBe(row.state === 'ready' && row.later > 0 && !f.phoneBusy);
      expect(acts.includes('type')).toBe(!f.phoneBusy && (row.state === 'failed' || (row.state === 'ready' && !row.item_id)));
      if (row.state === 'failed' && ai && !f.phoneBusy) expect(acts).toContain('again');
      if (row.state === 'ready' && !row.item_id && ai && !f.phoneBusy) {
        expect(acts.includes('again')).toBe(!!row.note || row.by === 'phone');
        if (row.photos.length === 1 && f.reader.pictures) expect(acts.includes('back-side')).toBe(row.certainty < 0.7);
      }
    }), { numRuns: 2000 });
  });
});

describe('a scan', () => {
  interface Stored { state: ScanRow['state']; hold: number; back: number; later: number; note: string; photos: ScanRow['photos'] }
  const stored = (more: Partial<Stored> = {}): Stored => ({ state: 'waiting', hold: 0, back: 0, later: 0, note: '', photos: [{ file: 'x', side: 'spine' }], ...more });
  /**
   * A companion with a slow connection, and the screen that the user has open.
   *
   * It keeps its own notes of what the user did and what the companion saved. So it does not
   * ask the rules if the rules are correct.
   */
  class World {
    now = 0;
    reader: ScanReader = AI;
    auto = true;
    rows = new Map<string, Stored>();
    /** What the companion told the screen the last time. */
    seen = { at: 0, rows: new Map<string, Stored>() };
    /** Each photo that the companion ever had, and each one that the user gave up. */
    saved = new Set<string>();
    gone = new Set<string>();
    taken: string[] = [];
    flow = rules.newFlow(AI, [], true, 'spine');
    onTheWay: rules.Order[] = [];
    /** The picture that the camera takes now. */
    taking: { back: string | null; cancelled: boolean } | null = null;
    /** The scans with no word yet that the companion has them. */
    open = new Set<string>();
    /** What is on the screen of the user. */
    questions: Array<{ row: string } | { local: string }> = [];
    field: string | null = null;
    view: rules.Flow['view'] = 'camera';
    held = false;
    away = false;
    switchedTo = true;
    ids = 0;
    /** The row of each back that the camera made. */
    backs = new Map<string, string>();
    /** The reader on the screen when the user made each photo, or sent it again. */
    readers = new Map<string, string>();
    /** The rows for which a word about the back was lost. The 60 seconds end such a wait. */
    lost = new Set<string>();

    do(event: rules.ScanEvent): void {
      const { flow, send } = rules.step(this.flow, event);
      const rowsBefore = this.flow.rows;
      this.note(event, rowsBefore);
      this.flow = flow;
      for (const order of send) {
        const { command } = order;
        if (command.do === 'add' || command.do === 'add_photo') expect(rules.readerKey(flow.reader), 'a photo goes to a reader that the user did not see').toBe(this.readers.get(rules.localId(command)));
        if (command.do === 'add_photo') expect(this.onTheWay.filter((o) => o.command.do === 'add_photo' && o.command.id === command.id), '2 backs of 1 row on the way').toEqual([]);
        if (order.key) expect(this.onTheWay.filter((o) => o.key === order.key), 'a second command for 1 row').toEqual([]);
        if (command.do === 'confirm') expect(event.on).toBe('command');
        // The row that the user saw counts.
        if (command.do === 'try_again' || command.do === 'phone_result' || command.do === 'confirm') {
          const row = this.seen.rows.get(command.id);
          if (row?.state === 'waiting') expect(this.now, `${command.do} in the 5 seconds`).toBeGreaterThanOrEqual(row.hold);
        }
        if (command.do === 'wait_for_back' && !command.on) {
          const comes = [...this.open].some((id) => this.backs.get(id) === command.id) || (this.taking?.back === command.id && !this.taking.cancelled);
          expect(comes, 'the row goes to the AI before its back').toBe(false);
        }
        this.onTheWay.push(order);
      }
      this.check();
    }
    /** A newer back of the same row takes the place of this one. */
    replaced(id: string): void {
      this.open.delete(id);
      this.gone.add(id.replace('back:', ''));
    }
    /** The backs of this row that wait on the page, and that are not on their way. */
    waiting(row: string, but: string): string[] {
      const sending = this.onTheWay.map(({ command }) => (command.do === 'add_photo' ? `back:${command.photo_id}` : ''));
      return [...this.open].filter((id) => id !== but && this.backs.get(id) === row && !sending.includes(id));
    }
    note(event: rules.ScanEvent, rows: readonly string[]): void {
      const { taking } = this;
      const reader = rules.readerKey(this.flow.reader);
      if (event.on === 'take') this.readers.set('', reader);
      if (event.on === 'again') this.readers.set(event.id, reader);
      if (event.on === 'shot') for (const id of [event.id, `back:${event.id}`]) this.readers.set(id, event.auto ? reader : this.readers.get('') ?? '');
      if (event.on === 'take') this.taking = { back: this.flow.aim.back?.id ?? null, cancelled: false };
      if (event.on === 'cancel_back' && taking?.back && taking.back === this.flow.aim.back?.id) taking.cancelled = true;
      if (event.on === 'no_shot') this.taking = null;
      if (event.on === 'shot') {
        this.taken.push(event.id);
        const back = event.auto ? null : taking?.back;
        if (back) this.backs.set(`back:${event.id}`, back);
        // Only the user, or a row that is gone, can make the screen drop a photo.
        if (!event.auto && taking?.cancelled) this.gone.add(event.id);
        else if (back && !rows.includes(back)) this.gone.add(event.id);
        else this.open.add(back ? `back:${event.id}` : event.id);
        if (back && this.open.has(`back:${event.id}`)) this.waiting(back, `back:${event.id}`).forEach((id) => this.replaced(id));
        if (!event.auto) this.taking = null;
      }
      if (event.on === 'type') this.field = event.id;
      if (event.on === 'show') [this.view, this.field] = [event.view, null];
      if (event.on === 'back') this.view = 'camera';
      if (event.on === 'pause') this.held = event.held;
      if (event.on === 'away') this.away = event.away;
      if (event.on === 'title' && !event.id) {
        this.field = null;
        this.open.add(event.newId);
      }
      if (event.on === 'drop') this.open.delete(event.id);
      if (event.on === 'auto' && !this.onTheWay.some((o) => o.key === 'auto')) this.switchedTo = event.to;
      if (event.on === 'update') {
        for (const id of event.rows) this.open.delete(id);
        if (this.field && !event.rows.includes(this.field)) this.field = null;
      }
      if (event.on === 'sent' && !event.ok && event.order.command.do === 'add_photo') {
        const id = rules.localId(event.order.command);
        if (this.waiting(event.order.command.id, id).length) this.replaced(id);
      }
      if (event.on === 'sent' && event.ok) {
        const { command } = event.order;
        if (command.do === 'add' || command.do === 'add_title' || command.do === 'add_photo') this.open.delete(rules.localId(command));
        if (command.do === 'set_title' && this.field === command.id) this.field = null;
      }
    }
    check(): void {
      const { flow, taking } = this;
      const here = new Set([...flow.locals.values()].map(({ command }) => (command.do === 'add_photo' ? command.photo_id : command.id)));
      expect(this.taken.filter((id) => !here.has(id) && !this.saved.has(id) && !this.gone.has(id)), 'a photo is lost').toEqual([]);
      expect([...flow.locals.keys()].sort(), 'the scans on the page').toEqual([...this.open].sort());
      expect(rules.lostIfLeft(flow)).toBe(this.open.size + (taking && !taking.cancelled ? 1 : 0));
      // No picture comes while the user does something else.
      const other = this.field !== null || this.questions.length > 0 || this.view === 'summary' || this.held || this.away || !!flow.reader.problem;
      expect(rules.mustPause(flow), 'the camera looks').toBe(other);
      if (flow.typing) expect(flow.rows).toContain(flow.typing);
      if (flow.aim.back) expect(flow.rows).toContain(flow.aim.back.id);
      expect(flow.aim.side === 'back').toBe(!!flow.aim.back);
      expect(!!flow.taking).toBe(!!taking);
      if (this.onTheWay.some((o) => o.key === 'auto')) expect(flow.auto).toBe(this.switchedTo);
      // With no word on its way, a row waits only for a back that can come.
      const coming = new Set([flow.aim.back?.id, taking?.cancelled ? null : taking?.back]);
      for (const { command } of flow.locals.values()) if (command.do === 'add_photo') coming.add(command.id);
      for (const [id, row] of this.rows) {
        const told = this.onTheWay.some(({ command }) => (command.do === 'wait_for_back' || command.do === 'add_photo') && command.id === id);
        if (row.state !== 'waiting' || told || this.lost.has(id) || !flow.rows.includes(id)) continue;
        if (flow.aim.back?.id === id) expect(row.back, 'the row does not wait').toBeGreaterThan(0);
        if (!coming.has(id)) expect(row.back, 'a row waits for nothing').toBe(0);
      }
    }
    /** The row as the user sees it, which can be old. */
    shown(id: string): ScanRow {
      const row = this.seen.rows.get(id) ?? stored();
      return { ...ROW, id, state: row.state, note: row.note, later: row.later, photos: row.photos, hold: Math.max(0, row.hold - this.seen.at) };
    }
    /** The companion does it. */
    save({ command }: rules.Order): void {
      // As in the kit, a late copy of a scan that is gone makes no row.
      if (command.do === 'add') {
        if (!this.saved.has(command.id)) this.rows.set(command.id, stored({ hold: command.auto ? this.now + 5 : 0, photos: [{ file: command.id, side: command.side }] }));
        this.saved.add(command.id);
      }
      if (command.do === 'add_title') {
        if (!this.saved.has(command.id)) this.rows.set(command.id, stored({ state: 'ready', photos: [] }));
        this.saved.add(command.id);
      }
      if (command.do === 'auto') this.auto = command.on;
      const row = 'id' in command ? this.rows.get(command.id) : undefined;
      if (command.do === 'add_photo') {
        // A photo for a row that is gone has no place. The user deleted the row.
        this.saved.add(command.photo_id);
        // As in the kit, 1 back stays, and it must be the newest one.
        const old = row?.photos.find((p) => p.side === 'back');
        if (old) expect(Number(command.photo_id.slice(1)), 'an old back takes the place of a new one').toBeGreaterThanOrEqual(Number(old.file.slice(1)));
        if (row) row.photos = [...row.photos.filter((p) => p.side !== 'back'), { file: command.photo_id, side: 'back' }];
        if (row) row.back = 0;
      }
      if (command.do === 'remove' || command.do === 'confirm') this.rows.delete(command.id);
      if (!row) return;
      if (command.do === 'wait_for_back') row.back = command.on ? this.now + 60 : 0;
      if (command.do === 'try_again') row.state = 'reading';
      if (command.do === 'phone_result' || command.do === 'set_title') row.state = 'ready';
      if (command.do === 'show_newest') row.later = 0;
    }
    update(): void {
      const copy = [...this.rows].map(([id, row]) => [id, { ...row, photos: [...row.photos] }] as [string, Stored]);
      this.seen = { at: this.now, rows: new Map(copy) };
      this.do({ on: 'update', reader: this.reader, rows: [...this.rows.keys()], auto: this.auto });
      if (!this.onTheWay.some((o) => o.key === 'auto')) expect(this.flow.auto).toBe(this.auto);
    }
    shot(auto: boolean, side: Side): void {
      const id = `p${++this.ids}`;
      this.do({ on: 'shot', id, auto, url: `blob:${id}`, shot: { side, photo: new Blob(), text: '', titles: [] } });
    }
    endTake(good: boolean): void {
      if (good) this.shot(false, this.flow.aim.side);
      else this.do({ on: 'no_shot' });
    }
    endOrder(i: number, done: boolean, answer: boolean): void {
      const picked = this.onTheWay[i % this.onTheWay.length];
      // The words about a back come in their order. A photo is slower, so a later word can overtake it.
      const before = this.onTheWay.slice(0, this.onTheWay.indexOf(picked)).find(({ command }) => command.do === 'wait_for_back' && 'id' in picked.command && command.id === picked.command.id);
      const order = before ?? picked;
      this.onTheWay.splice(this.onTheWay.indexOf(order), 1);
      const { command } = order;
      if (command.do === 'wait_for_back' || (done && command.do === 'add_photo')) this.lost[done ? 'delete' : 'add'](command.id);
      if (done) this.save(order);
      this.do({ on: 'sent', order, ok: done && answer });
    }
    ask(question: World['questions'][number]): void {
      this.questions.push(question);
      this.do({ on: 'ask' });
    }
    answer(yes: boolean): void {
      const question = this.questions.shift();
      this.do({ on: 'answer' });
      if (!question || !yes) return;
      if ('row' in question) this.do({ on: 'command', key: question.row, command: { do: 'remove', id: question.row } });
      else {
        this.gone.add(question.local.replace('back:', ''));
        this.do({ on: 'drop', id: question.local });
      }
    }
  }
  type Step = fc.Command<Record<string, never>, World>;
  const step = (name: string, can: (w: World) => boolean, run: (w: World) => void): Step => ({
    check: () => true, run: (_, w) => void (can(w) && run(w)), toString: () => name,
  });
  const n = fc.nat(5);
  const pick = (list: readonly string[], i: number): string => list[i % list.length];
  const always = (): boolean => true;
  const steps: Array<fc.Arbitrary<Step>> = [
    fc.constant(step('take', (w) => rules.canTake(w.flow, true, 'ready'), (w) => w.do({ on: 'take' }))),
    fc.boolean().map((good) => step(`picture ${good}`, (w) => !!w.taking, (w) => w.endTake(good))),
    fc.constant(step('automatic', (w) => w.flow.auto && !w.taking && !rules.mustPause(w.flow) && w.flow.aim.side !== 'back', (w) => w.shot(true, 'spine'))),
    fc.tuple(n, fc.boolean(), fc.boolean()).map(([i, done, answer]) => step(`saved ${i} ${done} ${answer}`, (w) => w.onTheWay.length > 0, (w) => w.endOrder(i, done, answer))),
    // The connection is good again, so the companion has each command.
    fc.array(n, { minLength: 1, maxLength: 4 }).map((order) => step(`all saved ${order.join()}`, (w) => w.onTheWay.length > 0, (w) => {
      for (let i = 0; w.onTheWay.length; i += 1) w.endOrder(order[i % order.length], true, true);
      w.update();
    })),
    fc.constant(step('update', always, (w) => w.update())),
    fc.nat(8).map((s) => step(`time ${s}`, always, (w) => {
      w.now += s;
      for (const row of w.rows.values()) if (row.state === 'waiting' && w.reader.ai && w.now >= row.hold && w.now >= row.back) row.state = 'reading';
    })),
    fc.constantFrom(...READERS).map((reader) => step(`reader ${JSON.stringify(reader)}`, always, (w) => {
      w.reader = reader;
      w.update();
    })),
    fc.constantFrom<Side>('cover', 'spine').map((side) => step(`side ${side}`, (w) => !w.flow.aim.back, (w) => w.do({ on: 'side', side }))),
    fc.constant(step('cancel the back', (w) => !!w.flow.aim.back, (w) => w.do({ on: 'cancel_back' }))),
    fc.constantFrom<rules.Flow['view']>('camera', 'summary').map((view) => step(view, always, (w) => w.do({ on: 'show', view }))),
    fc.constant(step('new title', always, (w) => w.do({ on: 'type', id: '' }))),
    fc.boolean().map((save) => step(`field ${save}`, (w) => w.flow.typing !== null, (w) => (save ? w.do({ on: 'title', id: w.flow.typing ?? '', title: 'x', newId: `t${++w.ids}` }) : w.do({ on: 'type', id: null })))),
    fc.boolean().map((held) => step(`held ${held}`, always, (w) => w.do({ on: 'pause', held }))),
    fc.boolean().map((away) => step(`away ${away}`, always, (w) => w.do({ on: 'away', away }))),
    fc.boolean().map((to) => step(`auto ${to}`, always, (w) => w.do({ on: 'auto', to }))),
    // The AI answers 1 row, or gives an error.
    fc.tuple(n, fc.constantFrom('ready', 'failed', 'later')).map(([i, end]) => step(`AI ${i} ${end}`, always, (w) => {
      const reading = [...w.rows.values()].filter((row) => row.state === 'reading');
      if (!reading.length) return;
      const row = reading[i % reading.length];
      row.state = end === 'failed' ? 'failed' : 'ready';
      row.note = end === 'failed' ? 'scan_ai_failed' : '';
      if (end === 'later') row.later += 1;
      w.update();
    })),
    // A tap on a button that the row really has.
    fc.tuple(n, fc.nat(11)).map(([i, j]) => step(`row ${i} ${j}`, (w) => w.flow.rows.length > 0, (w) => {
      const id = pick(w.flow.rows, i);
      const acts = rules.rowActs(w.shown(id), { reader: w.flow.reader, since: w.now - w.seen.at });
      const act = acts[j % acts.length];
      const send = (command: ScanCommand, key = id): void => w.do({ on: 'command', key, command });
      if (act === 'back-side') w.do({ on: 'back', id });
      else if (act === 'type') w.do({ on: 'type', id });
      else if (act === 'undo') send({ do: 'remove', id });
      else if (act === 'again') send({ do: 'try_again', id });
      else if (act === 'newest') send({ do: 'show_newest', id });
      else if (act === 'confirm') send({ do: 'confirm', id, choice: null });
      else if (act === 'phone') send({ do: 'phone_result', id, texts: {}, titles: [] }, `phone:${id}`);
      else if (act === 'stop') send({ do: 'stop', id, request_id: '' });
      else if (act === 'remove') w.ask({ row: id });
    })),
    // The user is fast: the whole picture of a back, and then the same button again.
    fc.tuple(n, fc.constantFrom('', 'cancel', 'take', 'twice')).map(([i, then]) => step(`back ${i} ${then}`, (w) => w.flow.rows.length > 0 && !w.taking, (w) => {
      const id = pick(w.flow.rows, i);
      const look = (): boolean => {
        if (rules.rowActs(w.shown(id), { reader: w.flow.reader, since: w.now - w.seen.at }).includes('back-side')) w.do({ on: 'back', id });
        return w.flow.aim.back?.id === id;
      };
      if (!look() || !rules.canTake(w.flow, true, 'ready')) return;
      w.do({ on: 'take' });
      w.endTake(true);
      if (!then || !look()) return;
      if (then === 'twice') {
        // The first one is still on its way, and then the reader can change.
        w.do({ on: 'take' });
        w.endTake(true);
        w.reader = READERS[i % READERS.length];
        return w.update();
      }
      if (then === 'take') w.do({ on: 'take' });
      w.do({ on: 'cancel_back' });
    })),
    fc.boolean().map((yes) => step(`answer ${yes}`, (w) => w.questions.length > 0, (w) => w.answer(yes))),
    fc.tuple(n, fc.boolean()).map(([i, drop]) => step(`unsaved ${i} ${drop}`, (w) => w.flow.locals.size > 0, (w) => {
      const id = pick([...w.flow.locals.keys()], i);
      const acts = rules.rowActs(ROW, { reader: w.flow.reader, since: 0, local: w.flow.locals.get(id)?.state });
      if (drop && acts.includes('drop-local')) w.ask({ local: id });
      else if (!drop && acts.includes('send-local')) w.do({ on: 'again', id });
    })),
    // A second screen of the same companion adds or removes a row.
    fc.tuple(n, fc.boolean()).map(([i, adds]) => step(`other screen ${i} ${adds}`, always, (w) => {
      if (adds) w.rows.set(`o${++w.ids}`, stored({ state: i % 2 ? 'ready' : 'failed' }));
      else if (w.rows.size) w.rows.delete(pick([...w.rows.keys()], i));
      w.update();
    })),
    // The phone is locked: the camera stops, and each command ends with no answer.
    fc.boolean().map((done) => step(`lock ${done}`, always, (w) => {
      if (w.taking) w.endTake(false);
      while (w.onTheWay.length) w.endOrder(0, done, false);
    })),
    // The user leaves and comes back. The screen asks if something would be lost.
    fc.boolean().map((yes) => step(`leave ${yes}`, always, (w) => {
      if ((w.open.size || w.taking) && !yes) return;
      for (const { command } of w.flow.locals.values()) w.gone.add(command.do === 'add_photo' ? command.photo_id : command.id);
      expect(rules.step(w.flow, { on: 'close' }).flow.locals.size).toBe(0);
      const closed = rules.step(w.flow, { on: 'close' }).flow;
      expect(rules.mustPause(closed)).toBe(true);
      expect(rules.step(closed, { on: 'show', view: 'camera' })).toEqual({ flow: closed, send: [] });
      w.taking = null;
      while (w.onTheWay.length) w.save(w.onTheWay.pop() as rules.Order);
      // The screen cannot say more. The 60 seconds end each wait.
      for (const row of w.rows.values()) row.back = 0;
      w.lost.clear();
      w.open.clear();
      [w.questions, w.field, w.view, w.held, w.away] = [[], null, 'camera', false, false];
      w.seen = { at: w.now, rows: new Map(w.rows) };
      w.flow = rules.newFlow(w.reader, [...w.rows.keys()], w.auto, 'spine');
      w.check();
    })),
  ];
  it('loses no photo, and does nothing that the user did not ask, in each order of events', async () => {
    await fc.assert(fc.property(fc.commands(steps, { maxCommands: 60, size: 'max' }), (commands) => {
      fc.modelRun(() => ({ model: {}, real: new World() }), commands);
    }), { numRuns: 1500 });
  }, 60000);

  const go = (flow: rules.Flow, ...events: rules.ScanEvent[]): rules.Step => events.reduce<rules.Step>((s, e) => rules.step(s.flow, e), { flow, send: [] });
  const PHOTO: Extract<rules.ScanEvent, { on: 'shot' }> = { on: 'shot', id: 'p', auto: false, url: 'u', shot: { side: 'back', photo: new Blob(), text: 't', titles: ['T'] } };
  const open = rules.newFlow(AI, ['a', 'b'], true, 'cover');
  it('keeps the back that the camera takes when the user taps Done', () => {
    const done = go(open, { on: 'back', id: 'a' }, { on: 'take' }, { on: 'show', view: 'summary' });
    // The row still waits, because its photo comes now.
    expect([done.send, done.flow.aim]).toEqual([[], { side: 'cover', back: null }]);
    const made = go(done.flow, PHOTO);
    expect(made.send).toMatchObject([{ command: { do: 'add_photo', id: 'a', photo_id: 'p', side: 'back', text: 't', titles: ['T'] }, key: 'new:back:p' }]);
    expect(go(done.flow, { on: 'no_shot' }).send).toEqual([{ command: { do: 'wait_for_back', id: 'a', on: false }, key: '' }]);
  });
  it('sends 1 back of a row at a time, and the newest one stays', () => {
    const second = { ...PHOTO, id: 'p2' };
    const third = { ...PHOTO, id: 'p3' };
    const take = [{ on: 'back', id: 'a' }, { on: 'take' }] as const;
    const first = go(open, ...take, PHOTO);
    const two = go(first.flow, ...take, second);
    expect([two.send, [...two.flow.locals.keys()]]).toEqual([[], ['back:p', 'back:p2']]);
    // A back that waits gives its place to a newer one.
    const three = go(two.flow, ...take, third);
    expect([...three.flow.locals.keys()]).toEqual(['back:p', 'back:p3']);
    for (const ok of [true, false]) {
      const next = go(three.flow, { on: 'sent', order: first.send[0], ok });
      expect(next.send).toMatchObject([{ command: { photo_id: 'p3' }, key: 'new:back:p3' }]);
      expect([...next.flow.locals.keys()]).toEqual(['back:p3']);
    }
    // With another reader, or with a problem of this one, the photo that waits needs a tap.
    for (const reader of [PHONE, { ...AI, problem: 'ai_gone' }]) {
      const held = go(two.flow, { on: 'update', reader, rows: ['a', 'b'], auto: true }, { on: 'sent', order: first.send[0], ok: true });
      expect([held.send, [...held.flow.locals].map(([id, l]) => [id, l.state])]).toEqual([[], [['back:p2', 'changed']]]);
    }
    const phone = go(two.flow, { on: 'update', reader: PHONE, rows: ['a', 'b'], auto: true });
    expect([...phone.flow.locals.values()].map((l) => l.state)).toEqual(['saving', 'changed']);
    const tapped = go(phone.flow, { on: 'again', id: 'back:p2' }, { on: 'sent', order: first.send[0], ok: true });
    expect(tapped.send).toMatchObject([{ command: { photo_id: 'p2' } }]);
    // A photo that could not be saved needs a tap already, and the row still says why.
    const lost = go(first.flow, { on: 'sent', order: first.send[0], ok: false }, { on: 'update', reader: PHONE, rows: ['a', 'b'], auto: true });
    expect([...lost.flow.locals.values()].map((l) => l.state)).toEqual(['unsaved']);
    // The same reader with another reason changes nothing.
    const same = go(two.flow, { on: 'update', reader: { ...AI, why: 'x' }, rows: ['a', 'b'], auto: true });
    expect([...same.flow.locals.values()].map((l) => l.state)).toEqual(['saving', 'saving']);
    // A back that goes again keeps its place in the list.
    const other = go(first.flow, { on: 'sent', order: first.send[0], ok: false }, { on: 'take' }, { ...PHOTO, id: 'n' }, { on: 'again', id: 'back:p' });
    expect([...other.flow.locals.keys()]).toEqual(['back:p', 'n']);
    // The save of the first one failed before the user took the second one.
    const failed = go(first.flow, { on: 'sent', order: first.send[0], ok: false });
    expect([...go(failed.flow, ...take, second).flow.locals.keys()]).toEqual(['back:p2']);
  });
  it('does not free a row while its back is being saved', () => {
    const saving = go(open, { on: 'back', id: 'a' }, { on: 'take' }, PHOTO);
    // The user looks for the back again, and then does something else.
    const again = go(saving.flow, { on: 'back', id: 'a' }).flow;
    expect(go(again, { on: 'cancel_back' }).send).toEqual([]);
    expect(go(again, { on: 'show', view: 'summary' }).send).toEqual([]);
    expect(go(again, { on: 'back', id: 'b' }).send).toMatchObject([{ command: { id: 'b', on: true } }]);
    expect(go(again, { on: 'take' }, { on: 'side', side: 'cover' }, { on: 'no_shot' }).send).toEqual([]);
    // With an error, the photo stays on the page, and to drop it frees the row.
    const failed = go(again, { on: 'cancel_back' }, { on: 'sent', order: saving.send[0], ok: false });
    expect(go(failed.flow, { on: 'drop', id: 'back:p' }).send).toMatchObject([{ command: { do: 'wait_for_back', id: 'a', on: false } }]);
    // The companion has it, so the next Cancel counts again.
    const saved = go(saving.flow, { on: 'sent', order: saving.send[0], ok: true }, { on: 'back', id: 'a' }, { on: 'cancel_back' });
    expect(saved.send).toMatchObject([{ command: { do: 'wait_for_back', id: 'a', on: false } }]);
  });
  it('lets a row wait for a second back only after the first one is saved', () => {
    const on = [{ command: { do: 'wait_for_back', id: 'a', on: true }, key: '' }];
    const saving = go(open, { on: 'back', id: 'a' }, { on: 'take' }, PHOTO);
    const again = go(saving.flow, { on: 'back', id: 'a' });
    expect(again.send).toEqual([]);
    for (const ok of [true, false]) {
      const end: rules.ScanEvent = { on: 'sent', order: saving.send[0], ok };
      expect(go(again.flow, end).send).toEqual(on);
      // The user does not want it any more, or wants the back of another row.
      expect(go(again.flow, { on: 'cancel_back' }, end).send).toEqual([]);
      expect(go(again.flow, { on: 'back', id: 'b' }, end).send).toEqual([]);
    }
    // A photo that could not be saved does not end a wait by itself.
    const failed = go(saving.flow, { on: 'sent', order: saving.send[0], ok: false }).flow;
    expect(go(failed, { on: 'back', id: 'a' }).send).toEqual(on);
  });
  it('does not end the back of another row', () => {
    const { flow, send } = go(open, { on: 'back', id: 'a' }, { on: 'take' }, { on: 'back', id: 'b' }, PHOTO);
    expect(send).toMatchObject([{ command: { do: 'add_photo', id: 'a' } }]);
    expect(flow.aim).toEqual({ side: 'back', back: { id: 'b', side: 'cover' } });
  });
  it('drops a back after Cancel, and says it if the row is gone', () => {
    const taking = go(open, { on: 'back', id: 'a' }, { on: 'take' }).flow;
    const cancelled = go(taking, { on: 'cancel_back' });
    expect(cancelled.send).toEqual([{ command: { do: 'wait_for_back', id: 'a', on: false }, key: '' }]);
    expect(go(cancelled.flow, PHOTO)).toEqual({ flow: { ...cancelled.flow, taking: null }, send: [] });
    expect(go(cancelled.flow, { on: 'no_shot' }).send).toEqual([]);
    const gone: rules.ScanEvent = { on: 'update', reader: AI, rows: ['b'], auto: true };
    expect(go(taking, gone).say).toBeUndefined();
    expect(go(taking, gone, PHOTO)).toMatchObject({ say: { key: 'back.gone' }, send: [] });
    expect(go(open, { on: 'back', id: 'a' }, gone).say).toEqual({ key: 'back.gone' });
  });
  it('tells what it did with a picture', () => {
    const front: rules.ScanEvent = { ...PHOTO, shot: { ...PHOTO.shot, side: 'cover' } };
    expect(go(open, { on: 'take' }, front).say).toEqual({ key: 'scan.taken', title: 'T' });
    const other: rules.ScanEvent = { on: 'update', reader: PHONE, rows: ['a', 'b'], auto: true };
    for (const first of [[], [{ on: 'back', id: 'a' } as const]]) {
      expect(go(open, ...first, { on: 'take' }, other, front)).toMatchObject({ say: { key: 'row.reader_changed' }, send: [] });
    }
    expect(go(open, { ...front, auto: true }).send).toMatchObject([{ command: { do: 'add', auto: true, side: 'cover' } }]);
  });
  it('keeps what the user wants until it is saved', () => {
    const off = go(open, { on: 'auto', to: false });
    expect(go(off.flow, { on: 'update', reader: AI, rows: [], auto: true }).flow.auto).toBe(false);
    expect(go(off.flow, { on: 'sent', order: off.send[0], ok: false }).flow.auto).toBe(true);
    expect(go(off.flow, { on: 'sent', order: off.send[0], ok: true }, { on: 'update', reader: AI, rows: [], auto: false }).flow.auto).toBe(false);
  });
  it('counts the picture that comes now, if the user did not cancel it', () => {
    const taking = go(open, { on: 'back', id: 'a' }, { on: 'take' }).flow;
    expect([open, taking, go(taking, { on: 'cancel_back' }).flow].map(rules.lostIfLeft)).toEqual([0, 1, 0]);
  });
  it('keeps the front that the camera takes if the user cancels the back of another row', () => {
    const front: rules.ScanEvent = { ...PHOTO, shot: { ...PHOTO.shot, side: 'cover' } };
    const { send } = go(open, { on: 'take' }, { on: 'back', id: 'a' }, { on: 'cancel_back' }, front);
    expect(send).toMatchObject([{ command: { do: 'add', id: 'p', side: 'cover' } }]);
  });
  it('lets the row wait if the picture of its back fails and the user still looks at it', () => {
    expect(go(open, { on: 'back', id: 'a' }, { on: 'take' }, { on: 'no_shot' }).send).toEqual([]);
  });
  it('believes the companion if the answer to the switch was lost', () => {
    const off = go(open, { on: 'auto', to: false });
    const end = (ok: boolean): rules.ScanEvent => ({ on: 'sent', order: off.send[0], ok });
    const says = (auto: boolean): rules.ScanEvent => ({ on: 'update', reader: AI, rows: [], auto });
    expect(go(off.flow, says(false), end(false)).flow.auto).toBe(false);
    // The next change fails, so the last one that was saved counts.
    const on = go(off.flow, end(true), { on: 'auto', to: true });
    expect(go(on.flow, { on: 'sent', order: on.send[0], ok: false }).flow.auto).toBe(false);
  });
  it('frees the row if the user drops its back', () => {
    const phone: rules.ScanEvent = { on: 'update', reader: PHONE, rows: ['a', 'b'], auto: true };
    const first = go(open, { on: 'back', id: 'a' }, { on: 'take' }, phone, PHOTO);
    const off = [{ command: { do: 'wait_for_back', id: 'a', on: false }, key: '' }];
    const drop: rules.ScanEvent = { on: 'drop', id: 'back:p' };
    expect(go(first.flow, drop).send).toEqual(off);
    // Another photo of this back comes.
    expect(go(first.flow, { on: 'back', id: 'a' }, drop).send).toEqual([]);
    expect(go(first.flow, { on: 'back', id: 'a' }, { on: 'take' }, { on: 'show', view: 'summary' }, drop).send).toEqual([]);
    expect(go(first.flow, { ...phone, rows: ['b'] }, drop).send).toEqual([]);
    // A second photo of this back takes its place, so the first one is not there to drop.
    const two = go(first.flow, { on: 'back', id: 'a' }, { on: 'take' }, { ...PHOTO, id: 'q' });
    expect([...two.flow.locals.keys()]).toEqual(['back:q']);
    expect(go(two.flow, drop).send).toEqual([]);
    // The photo goes again, so the camera does not ask for the back.
    const again = go(first.flow, { on: 'back', id: 'a' }, { on: 'again', id: 'back:p' });
    expect([again.flow.aim.back, again.send.map((o) => o.command.do)]).toEqual([null, ['add_photo']]);
  });
  it('waits until each question has its answer', () => {
    const two = go(open, { on: 'ask' }, { on: 'ask' }, { on: 'answer' }).flow;
    expect([rules.mustPause(two), rules.mustPause(go(two, { on: 'answer' }).flow)]).toEqual([true, false]);
  });
  it('closes the field of a row only if its title is saved', () => {
    const typed = go(open, { on: 'type', id: 'a' }, { on: 'title', id: 'a', title: 'X', newId: '' });
    const end = (ok: boolean): rules.ScanEvent => ({ on: 'sent', order: typed.send[0], ok });
    expect([go(typed.flow, end(false)).flow.typing, go(typed.flow, end(true)).flow.typing]).toEqual(['a', null]);
    // Another field that is open by now stays.
    expect(go(typed.flow, { on: 'type', id: 'b' }, end(true)).flow.typing).toBe('b');
  });
});

it('a row cannot be confirmed while the companion looks for its title', () => {
  const ready: ScanRow = { ...ROW, state: 'ready', certainty: 0.9 };
  const facts = { reader: PHONE, since: 0 };
  expect(rules.rowActs(ready, facts)).toContain('confirm');
  expect(rules.rowActs({ ...ready, searching: true }, facts)).toEqual(['remove']);
});
