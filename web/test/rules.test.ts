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
    for (const one of [{ view: 'summary' as const }, { typing: '' }, { typing: 'a' }, { asking: 1 }, { held: true }, { closed: true }, { reader: { ...PHONE, problem: 'ai_gone' } }]) {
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
      // Nothing goes to an AI by a button if the label does not show one.
      if (!ai) expect(acts).not.toContain('again');
      if (!ai || !f.reader.pictures || row.photos.some((p) => p.side === 'back')) expect(acts).not.toContain('back-side');
      if (!row.photos.length || f.phoneBusy) expect(acts).not.toContain('phone');
      // In the 5 seconds the user can only add to the picture or remove it.
      if (held) expect(acts.filter((a) => a !== 'back-side')).toEqual(f.phoneBusy ? [] : ['undo']);
      expect(acts.includes('remove')).toBe(!held);
      expect(acts.includes('confirm')).toBe(row.state === 'ready' && !row.item_id && !f.phoneBusy);
      expect(acts.includes('compare')).toBe(row.state === 'ready' && !!row.item_id && !f.phoneBusy);
      expect(acts.includes('stop')).toBe(row.state === 'reading' && !f.phoneBusy);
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
  /** A companion with a slow connection, and the screen that the user has open. */
  class World {
    now = 0;
    reader: ScanReader = AI;
    auto = true;
    rows = new Map<string, { hold: number; back: number; reading: boolean; photos: string[] }>();
    /** Each photo that the companion ever had, and each one that the user gave up. */
    saved = new Set<string>();
    gone = new Set<string>();
    taken: string[] = [];
    flow = rules.newFlow(AI, [], true, 'spine');
    onTheWay: rules.Order[] = [];
    taking = false;
    ids = 0;
    said: string[] = [];
    /** The rows that wait for a back, as the screen told it. */
    waits = new Set<string>();

    do(event: rules.ScanEvent): void {
      const before = this.flow;
      const { flow, send, say } = rules.step(before, event);
      this.flow = flow;
      for (const order of send) {
        const { command } = order;
        if (order.key) expect(this.onTheWay.filter((o) => o.key === order.key), 'a second command for 1 row').toEqual([]);
        if (command.do === 'confirm') expect(event.on).toBe('command');
        if (command.do === 'add_photo') this.waits.delete(command.id);
        if (command.do === 'wait_for_back') this.waits[command.on ? 'add' : 'delete'](command.id);
        this.onTheWay.push(order);
      }
      if (say) this.said.push(say.key);
      if (event.on === 'shot') {
        this.taken.push(event.id);
        if (say?.key === 'back.gone' || before.taking?.cancelled) this.gone.add(event.id);
      }
      this.check();
    }
    check(): void {
      const { flow } = this;
      const here = new Set([...flow.locals.values()].map(({ command }) => (command.do === 'add_photo' ? command.photo_id : command.id)));
      expect(this.taken.filter((id) => !here.has(id) && !this.saved.has(id) && !this.gone.has(id)), 'a photo is lost').toEqual([]);
      expect(rules.mustPause(flow)).toBe(flow.typing !== null || flow.asking > 0 || flow.view === 'summary' || flow.held || !!flow.reader.problem);
      // A field is open only in a row that is there.
      if (flow.typing) expect(flow.rows).toContain(flow.typing);
      if (flow.aim.back) expect(flow.rows).toContain(flow.aim.back.id);
      expect(flow.aim.side === 'back').toBe(!!flow.aim.back);
      expect(!!flow.taking).toBe(this.taking);
      expect(rules.lostIfLeft(flow)).toBe(flow.locals.size + (flow.taking && !flow.taking.cancelled ? 1 : 0));
      // No row waits for a back that does not come. A changed reader keeps it up to 60 seconds.
      const changed = [...flow.locals.values()].some((l) => l.state === 'changed');
      if (!flow.aim.back && !this.taking && !changed) expect([...this.waits].filter((id) => flow.rows.includes(id))).toEqual([]);
    }
    shown(id: string): ScanRow {
      const row = this.rows.get(id);
      return { ...ROW, id, state: row?.reading ? 'reading' : 'waiting', hold: Math.max(0, (row?.hold ?? 0) - this.now), photos: (row?.photos ?? []).map((file, i) => ({ file, side: i ? 'back' : 'spine' })) };
    }
    /** The companion does it. */
    save({ command }: rules.Order): void {
      if (command.do === 'add' && !this.rows.has(command.id)) this.rows.set(command.id, { hold: command.auto ? this.now + 5 : 0, back: 0, reading: false, photos: [command.id] });
      if (command.do === 'add') this.saved.add(command.id);
      if (command.do === 'add_title') this.rows.set(command.id, { hold: 0, back: 0, reading: false, photos: [] });
      if (command.do === 'auto') this.auto = command.on;
      const row = 'id' in command ? this.rows.get(command.id) : undefined;
      if (command.do === 'add_photo') {
        // A photo for a row that is gone has no place. The user deleted the row.
        this.saved.add(command.photo_id);
        row?.photos.push(command.photo_id);
      }
      if (command.do === 'remove' || command.do === 'confirm') this.rows.delete(command.id);
      if (row && command.do === 'wait_for_back') row.back = command.on ? this.now + 60 : 0;
      if (row && command.do === 'try_again') {
        expect(this.now, 'sent in the 5 seconds').toBeGreaterThanOrEqual(row.hold);
        row.reading = true;
      }
    }
    update(): void {
      this.do({ on: 'update', reader: this.reader, rows: [...this.rows.keys()], auto: this.auto });
    }
    shot(auto: boolean, side: Side): void {
      const id = `p${++this.ids}`;
      this.do({ on: 'shot', id, auto, url: `blob:${id}`, shot: { side, photo: new Blob(), text: '', titles: [] } });
    }
    endTake(good: boolean): void {
      this.taking = false;
      if (good) this.shot(false, this.flow.aim.side);
      else this.do({ on: 'no_shot' });
    }
    endOrder(i: number, done: boolean, answer: boolean): void {
      const [order] = this.onTheWay.splice(i % this.onTheWay.length, 1);
      if (done) this.save(order);
      this.do({ on: 'sent', order, ok: done && answer });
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
    fc.constant(step('take', (w) => rules.canTake(w.flow, true, 'ready'), (w) => {
      w.taking = true;
      w.do({ on: 'take' });
    })),
    fc.boolean().map((good) => step(`picture ${good}`, (w) => w.taking, (w) => w.endTake(good))),
    fc.constant(step('automatic', (w) => w.flow.auto && !w.taking && !rules.mustPause(w.flow) && w.flow.aim.side !== 'back', (w) => w.shot(true, 'spine'))),
    fc.tuple(n, fc.boolean(), fc.boolean()).map(([i, done, answer]) => step(`saved ${i} ${done} ${answer}`, (w) => w.onTheWay.length > 0, (w) => w.endOrder(i, done, answer))),
    fc.constant(step('update', always, (w) => w.update())),
    fc.nat(8).map((s) => step(`time ${s}`, always, (w) => {
      w.now += s;
      for (const row of w.rows.values()) if (w.reader.ai && w.now >= row.hold && w.now >= row.back) row.reading = true;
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
    fc.boolean().map((to) => step(`auto ${to}`, always, (w) => w.do({ on: 'auto', to }))),
    // A tap on a button that the row really has.
    fc.tuple(n, n, fc.boolean()).map(([i, j, yes]) => step(`row ${i} ${j} ${yes}`, (w) => w.flow.rows.length > 0, (w) => {
      const id = pick(w.flow.rows, i);
      const acts = rules.rowActs(w.shown(id), { reader: w.flow.reader, since: 0 });
      const act = acts[j % acts.length];
      const key = id;
      if (act === 'back-side') w.do({ on: 'back', id });
      else if (act === 'type') w.do({ on: 'type', id });
      else if (act === 'undo') w.do({ on: 'command', key, command: { do: 'remove', id } });
      else if (act === 'again') w.do({ on: 'command', key, command: { do: 'try_again', id } });
      else if (act === 'remove') {
        w.do({ on: 'ask' });
        w.do({ on: 'answer' });
        if (yes) w.do({ on: 'command', key, command: { do: 'remove', id } });
      }
    })),
    n.map((i) => step(`type in row ${i}`, (w) => w.flow.rows.length > 0, (w) => w.do({ on: 'type', id: pick(w.flow.rows, i) }))),
    n.map((i) => step(`confirm ${i}`, (w) => w.flow.rows.length > 0, (w) => w.do({ on: 'command', key: pick(w.flow.rows, i), command: { do: 'confirm', id: pick(w.flow.rows, i), choice: null } }))),
    fc.tuple(n, fc.boolean()).map(([i, drop]) => step(`unsaved ${i} ${drop}`, (w) => w.flow.locals.size > 0, (w) => {
      const id = pick([...w.flow.locals.keys()], i);
      const acts = rules.rowActs(ROW, { reader: w.flow.reader, since: 0, local: w.flow.locals.get(id)?.state });
      if (drop && acts.includes('drop-local')) {
        w.gone.add(id.replace('back:', ''));
        w.do({ on: 'drop', id });
      } else if (!drop && acts.includes('send-local')) w.do({ on: 'again', id });
    })),
    // A second screen of the same companion adds or removes a row.
    fc.tuple(n, fc.boolean()).map(([i, adds]) => step(`other screen ${i} ${adds}`, always, (w) => {
      if (adds) w.rows.set(`o${++w.ids}`, { hold: 0, back: 0, reading: false, photos: ['x'] });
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
      if (rules.lostIfLeft(w.flow) && !yes) return;
      for (const { command } of w.flow.locals.values()) w.gone.add(command.do === 'add_photo' ? command.photo_id : command.id);
      expect(rules.step(w.flow, { on: 'close' }).flow.locals.size).toBe(0);
      const closed = rules.step(w.flow, { on: 'close' }).flow;
      expect(rules.mustPause(closed)).toBe(true);
      expect(rules.step(closed, { on: 'show', view: 'camera' })).toEqual({ flow: closed, send: [] });
      w.taking = false;
      while (w.onTheWay.length) w.save(w.onTheWay.pop() as rules.Order);
      w.waits.clear();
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
  it('closes the field of a row only if its title is saved', () => {
    const typed = go(open, { on: 'type', id: 'a' }, { on: 'title', id: 'a', title: 'X', newId: '' });
    const end = (ok: boolean): rules.ScanEvent => ({ on: 'sent', order: typed.send[0], ok });
    expect([go(typed.flow, end(false)).flow.typing, go(typed.flow, end(true)).flow.typing]).toEqual(['a', null]);
    // Another field that is open by now stays.
    expect(go(typed.flow, { on: 'type', id: 'b' }, end(true)).flow.typing).toBe('b');
  });
});
