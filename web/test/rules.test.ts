import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import * as rules from '../src/screen/rules';
import type { ScanCommand, ScanReader } from '../src/screen/types';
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
    expect(rules.lostIfLeft(r.locals, true)).toBe(m.here.size + 1);
    expect(rules.lostIfLeft(r.locals, false)).toBe(m.here.size);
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
  it('are never lost, and keep their order', () => {
    fc.assert(fc.property(fc.commands(steps, { maxCommands: 40 }), (commands) => {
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
  it('are above the saved ones, the newest first', () => {
    fc.assert(fc.property(fc.array(fc.nat()), fc.array(fc.nat()), (rows, locals) => {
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
  it('holds 1 row at a time, frees it 1 time, and gives the side back', () => {
    fc.assert(fc.property(sides, fc.array(act, { maxLength: 30 }), (first, acts) => {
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
  it('is never there 2 times, and starts by itself only 1 time', () => {
    fc.assert(fc.property(fc.array(act, { maxLength: 40 }), (acts) => {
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

describe('the camera', () => {
  const facts = fc.record({
    camera: fc.boolean(), taking: fc.boolean(), text: fc.constantFrom<rules.ReaderState['at']>('off', 'loading', 'ready', 'stopped', 'none'),
    reader: fc.record({ ai: fc.boolean(), pictures: fc.boolean(), problem: fc.constantFrom('', 'ai_gone') }).map((r) => ({ ...PHONE, ...r })),
  });
  it('takes a picture with a tap only if somebody can use it', () => {
    fc.assert(fc.property(facts, (now) => {
      const can = rules.canTake(now);
      if (!now.camera || now.taking || now.reader.problem) expect(can).toBe(false);
      else if (now.reader.ai && now.reader.pictures) expect(can).toBe(true);
      else expect(can).toBe(now.text !== 'off' && now.text !== 'loading');
    }));
  });
  it('looks at nothing while the user does something else', () => {
    const none = { summary: false, typing: false, asking: false, held: false, reader: PHONE };
    expect(rules.mustPause(none)).toBe(false);
    for (const one of ['summary', 'typing', 'asking', 'held']) expect(rules.mustPause({ ...none, [one]: true }), one).toBe(true);
    expect(rules.mustPause({ ...none, reader: { ...PHONE, problem: 'ai_gone' } })).toBe(true);
  });
});
