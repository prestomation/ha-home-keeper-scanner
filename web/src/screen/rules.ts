// The rules of the scan screen: what it does next, with no page and no timer. Pure functions.

import type { Side } from '../types';
import type { Shot } from './eye';
import type { ScanCommand, ScanReader, ScanRow } from './types';

export type NewScan = Extract<ScanCommand, { do: 'add' | 'add_title' | 'add_photo' }>;

// ── The scans that the companion does not have yet ──

export interface Local {
  command: NewScan;
  /** The address of the picture on this page, or empty. */
  photo: string;
  /** `changed` is a picture for a reader that the user did not see. It waits for a tap. */
  state: 'saving' | 'unsaved' | 'changed';
}

export type Locals = ReadonlyMap<string, Local>;

/** The key of a scan in the list, which is not the row if it is a photo of the back. */
export const localId = (command: NewScan): string => (command.do === 'add_photo' ? `back:${command.photo_id}` : command.id);

/** Keep a new scan. The same scan again keeps its place. */
export function keep(locals: Locals, command: NewScan, photo: string, state: Local['state']): Locals {
  return new Map(locals).set(localId(command), { command, photo, state });
}

export function drop(locals: Locals, ids: Iterable<string>): Locals {
  const next = new Map(locals);
  for (const id of ids) next.delete(id);
  return next;
}

/** The command of this scan ended. One that the companion showed before that is gone. */
export function sent(locals: Locals, id: string, ok: boolean): Locals {
  const local = locals.get(id);
  if (!local) return locals;
  return ok ? drop(locals, [id]) : keep(locals, local.command, local.photo, 'unsaved');
}

/** The scan to send again after a tap. 1 that is on its way does not go again. */
export function toSend(locals: Locals, id: string): Local | undefined {
  const local = locals.get(id);
  return local?.state === 'saving' ? undefined : local;
}

/** The list during the scan has the newest at the top, also if it is not saved yet. */
export const newestFirst = <T>(rows: readonly T[], locals: readonly T[]): T[] => [...rows, ...locals].reverse();

// ── The side that the next picture shows ──

export interface Aim {
  side: Side;
  /** The row whose back the next picture shows, and the side to go back to. */
  back: { id: string; side: Side } | null;
}

export interface Turn {
  aim: Aim;
  /** What to tell the companion, in this order. */
  send: ScanCommand[];
}

/** The next picture is no longer for the back. With `tell`, the row can go to the AI now. */
export function endBack(aim: Aim, tell: boolean): Turn {
  const { back } = aim;
  if (!back) return { aim, send: [] };
  return { aim: { side: back.side, back: null }, send: tell ? [{ do: 'wait_for_back', id: back.id, on: false }] : [] };
}

export function startBack(aim: Aim, id: string): Turn {
  if (aim.back?.id === id) return { aim, send: [] };
  const before = endBack(aim, true);
  return {
    aim: { side: 'back', back: { id, side: before.aim.side } },
    send: [...before.send, { do: 'wait_for_back', id, on: true }],
  };
}

export function pickSide(aim: Aim, side: Side): Turn {
  const { send } = endBack(aim, true);
  return { aim: { side, back: null }, send };
}

// ── The text reader ──

export interface ReaderState {
  at: 'off' | 'loading' | 'ready' | 'stopped' | 'none';
  /** It started again by itself. After that, the user starts it. */
  again: boolean;
}

/** `start` is true if a reader must start now. There is never more than 1. */
export interface ReaderTurn {
  reader: ReaderState;
  start: boolean;
}

export function startReader(reader: ReaderState, can: boolean): ReaderTurn {
  if (!can) return { reader: { ...reader, at: 'none' }, start: false };
  if (reader.at === 'loading' || reader.at === 'ready') return { reader, start: false };
  return { reader: { ...reader, at: 'loading' }, start: true };
}

export const readerStarted = (reader: ReaderState, ok: boolean): ReaderState => ({ ...reader, at: ok ? 'ready' : 'stopped' });

/** The reader stopped. It starts again by itself 1 time. */
export function readerLost(reader: ReaderState): ReaderTurn {
  if (reader.at !== 'ready') return { reader, start: false };
  if (reader.again) return { reader: { ...reader, at: 'stopped' }, start: false };
  return { reader: { at: 'loading', again: true }, start: true };
}

// ── The camera ──

/** What the label says about the reader. Another label is a reader that the user did not see. */
export const readerKey = ({ ai, name, pictures, problem }: ScanReader): string => JSON.stringify([ai, name, pictures, problem]);

/** True if a tap on the button gives a picture that somebody can read. */
export function canTake({ reader, taking }: Pick<Flow, 'reader' | 'taking'>, camera: boolean, text: ReaderState['at']): boolean {
  const noText = text === 'off' || text === 'loading';
  return camera && !taking && !reader.problem && (!noText || (reader.ai && reader.pictures));
}

/** True if the camera must not look now, so that no picture comes that the user does not expect. */
export function mustPause(flow: Pick<Flow, 'view' | 'typing' | 'asking' | 'held' | 'away' | 'closed' | 'reader'>): boolean {
  return flow.view === 'summary' || flow.typing !== null || flow.asking > 0 || flow.held || flow.away || flow.closed || !!flow.reader.problem;
}

// ── The buttons of a row ──

export type RowAct = 'drop-local' | 'send-local' | 'phone' | 'back-side' | 'undo' | 'stop' | 'type' | 'again' | 'newest' | 'compare' | 'confirm' | 'remove';

/** Below this certainty, the screen says "Not sure". */
export const SURE = 0.7;

export interface RowFacts {
  reader: ScanReader;
  /** Seconds since the state came from the companion. */
  since: number;
  /** The phone reads the photos of this row now. */
  phoneBusy?: boolean;
  /** The row is not in the companion yet, or could not be saved. */
  local?: Local['state'];
}

/** What the user can do with a row, in the order on the screen. `remove` has its own place. */
export function rowActs(row: ScanRow, { reader, since, phoneBusy, local }: RowFacts): RowAct[] {
  const on = (is: boolean, ...acts: RowAct[]): RowAct[] => (is ? acts : []);
  // With a problem of the AI, nothing goes out before the user chooses the phone.
  if (local) return local === 'saving' ? [] : ['drop-local', ...on(!reader.problem, 'send-local')];
  if (row.searching) return ['remove'];
  const ai = reader.ai && !reader.problem;
  const phone = on(row.photos.length > 0, 'phone');
  const back = on(ai && reader.pictures && !row.photos.some((p) => p.side === 'back'), 'back-side');
  // An automatic picture did not go out yet, so to remove it costs nothing.
  const held = row.state === 'waiting' && row.hold - since > 0;
  if (phoneBusy) return on(!held, 'remove');
  if (held) return [...back, 'undo'];
  if (row.state === 'waiting') return [...back, ...phone, 'remove'];
  if (row.state === 'reading') return [...phone, 'stop', 'remove'];
  // The user took another result, but the AI still works, and the other scans wait for it.
  const stop = on(row.request_id !== null, 'stop');
  if (row.state === 'failed') return [...stop, ...phone, ...back, 'type', ...on(ai, 'again'), 'remove'];
  const newest = on(row.later > 0, 'newest');
  if (row.item_id) return [...stop, ...newest, 'compare', 'remove'];
  // The phone has read it, or the AI gave an error. The user can ask the AI with a tap.
  const ask = on(ai && (!!row.note || row.by === 'phone'), 'again');
  return [...stop, ...newest, ...(row.certainty < SURE ? back : []), ...ask, 'type', 'confirm', 'remove'];
}

// ── The scan: what the screen knows, and what comes next ──

export interface Flow {
  reader: ScanReader;
  /** The rows that the companion has. */
  rows: readonly string[];
  /** Take a picture with no tap. */
  auto: boolean;
  /** The last value of `auto` that came from the companion. */
  autoSaved: boolean;
  view: 'camera' | 'summary';
  /** The row whose title the user types, or empty for a new one. */
  typing: string | null;
  /** The questions that are open. */
  asking: number;
  /** The companion shows something in front of the scan. */
  held: boolean;
  /** The screen is kept, and it is not on the page. */
  away: boolean;
  aim: Aim;
  /** The picture that the camera takes now after a tap. */
  taking: { back: string | null; reader: string; cancelled: boolean } | null;
  /** The scans that the companion does not have yet. */
  locals: Locals;
  /** The commands that are on their way. */
  busy: ReadonlySet<string>;
  closed: boolean;
}

/** A command to send. A second one with the same key must wait for a new tap. */
export interface Order {
  command: ScanCommand;
  key: string;
}

export interface Step {
  flow: Flow;
  send: Order[];
  /** What to tell the user, as a text key. */
  say?: { key: 'scan.taken' | 'row.reader_changed' | 'back.gone'; title?: string };
}

export type ScanEvent =
  /** The companion has a new state, also because of another screen. */
  | { on: 'update'; reader: ScanReader; rows: readonly string[]; auto: boolean }
  /** The user taps the camera button. Then `shot` or `no_shot` comes. */
  | { on: 'take' }
  | { on: 'shot'; id: string; shot: Shot; url: string; auto: boolean }
  | { on: 'no_shot' }
  | { on: 'sent'; order: Order; ok: boolean }
  | { on: 'side'; side: Side }
  | { on: 'back'; id: string }
  | { on: 'cancel_back' }
  | { on: 'show'; view: Flow['view'] }
  | { on: 'type'; id: string | null }
  | { on: 'title'; id: string; title: string; newId: string }
  | { on: 'ask' }
  | { on: 'answer' }
  | { on: 'pause'; held: boolean }
  | { on: 'away'; away: boolean }
  | { on: 'auto'; to: boolean }
  /** A tap on a button of a row, for 1 command. */
  | { on: 'command'; key: string; command: ScanCommand }
  | { on: 'drop'; id: string }
  | { on: 'again'; id: string }
  | { on: 'close' };

export const newFlow = (reader: ScanReader, rows: readonly string[], auto: boolean, side: Side): Flow => ({
  reader, rows, auto, autoSaved: auto, view: 'camera', typing: null, asking: 0, held: false, away: false, aim: { side, back: null }, taking: null, locals: new Map(), busy: new Set(), closed: false,
});

/** The scans that are lost if the user leaves now, with the picture that the camera takes. */
export const lostIfLeft = ({ locals, taking }: Pick<Flow, 'locals' | 'taking'>): number => locals.size + (taking && !taking.cancelled ? 1 : 0);

const only = (flow: Flow): Step => ({ flow, send: [] });

function order(flow: Flow, key: string, command: ScanCommand): Step {
  if (flow.busy.has(key)) return only(flow);
  return { flow: { ...flow, busy: new Set(flow.busy).add(key) }, send: [{ command, key }] };
}

/** The backs of this row that the page has and the companion does not. */
const backsOf = ({ locals }: Flow, row: string): Local[] => [...locals.values()].filter(({ command }) => command.do === 'add_photo' && command.id === row);

/** True if the camera takes the back of this row now, or the page has it and the companion does not. */
const backComes = (flow: Flow, row: string): boolean => (!!flow.taking && !flow.taking.cancelled && flow.taking.back === row) || backsOf(flow, row).length > 0;

/** The row can go to the AI now. If its back comes, that photo frees the row. An earlier word
 * would let the row go with no back. */
const free = (flow: Flow, row: string): Order[] => (backComes(flow, row) ? [] : [{ command: { do: 'wait_for_back', id: row, on: false }, key: '' }]);

/** The row waits for its back. A photo that is being saved can come after this word and end the
 * wait, or before it. So the word goes out when the photo is saved. */
const wait = (flow: Flow, row: string): Order[] => (backsOf(flow, row).some((l) => l.state === 'saving') ? [] : [{ command: { do: 'wait_for_back', id: row, on: true }, key: '' }]);

function aimAt(flow: Flow, { aim, send }: Turn): Step {
  const orders = send.flatMap((c) => (c.do === 'wait_for_back' ? (c.on ? wait : free)(flow, c.id) : [{ command: c, key: '' }]));
  return { flow: { ...flow, aim }, send: orders };
}

const keyOf = (command: NewScan): string => `new:${localId(command)}`;

/**
 * Keep a new scan on the page until the companion has it.
 *
 * The companion keeps 1 back for a row, and the last one that comes wins. So the page sends 1 at
 * a time, and a new back takes the place of an older one that is not on its way.
 */
function add(flow: Flow, command: NewScan, url: string, changed = false): Step {
  const backs = command.do === 'add_photo' ? backsOf(flow, command.id).map((l) => l.command) : [];
  const old = backs.filter((c) => !flow.busy.has(keyOf(c)));
  const locals = drop(flow.locals, old.map(localId).filter((id) => id !== localId(command)));
  const next = { ...flow, locals: keep(locals, command, url, changed ? 'changed' : 'saving') };
  return changed || old.length < backs.length ? only(next) : order(next, keyOf(command), command);
}

/** A back is saved, or not. Then the newer one that waited for that goes out. */
function afterBack(before: Flow, row: string, id: string, ok: boolean): Step {
  const newer = backsOf(before, row).find((l) => localId(l.command) !== id);
  const flow = newer && !ok ? { ...before, locals: drop(before.locals, [id]) } : before;
  if (newer?.state === 'saving') return order(flow, keyOf(newer.command), newer.command);
  // The user takes this back again, and the word for that did not go out yet.
  return { flow, send: flow.aim.back?.id === row ? wait(flow, row) : [] };
}

function shot(before: Flow, { id, shot: made, url, auto }: Extract<ScanEvent, { on: 'shot' }>): Step {
  const { taking } = before;
  const flow = auto ? before : { ...before, taking: null };
  if (!auto && (!taking || taking.cancelled)) return only(flow);
  const changed = !auto && taking?.reader !== readerKey(flow.reader);
  const { side, photo, text, titles } = made;
  const back = auto ? null : taking?.back;
  if (!back) {
    const step = add(flow, { do: 'add', id, auto, side, photo, text, titles }, url, changed);
    return { ...step, say: { key: changed ? 'row.reader_changed' : 'scan.taken', title: titles[0] } };
  }
  if (!flow.rows.includes(back)) return { ...only(flow), say: { key: 'back.gone' } };
  // The user can take the back of another row by now.
  const { aim } = flow.aim.back?.id === back ? endBack(flow.aim, false) : flow;
  const step = add({ ...flow, aim }, { do: 'add_photo', id: back, photo_id: id, side: 'back', photo, text, titles }, url, changed);
  return changed ? { ...step, say: { key: 'row.reader_changed' } } : step;
}

/** Only a back can wait for another one. It was for the reader that the user saw, so with a new
 * reader it needs a tap. */
function holdBacks({ locals, busy }: Flow): Locals {
  const waits = ({ command, state }: Local): boolean => state === 'saving' && !busy.has(keyOf(command));
  return new Map([...locals].map(([id, local]) => [id, waits(local) ? { ...local, state: 'changed' } : local]));
}

function update(before: Flow, { reader, rows, auto }: Extract<ScanEvent, { on: 'update' }>): Step {
  const there = new Set(rows);
  const typing = before.typing && !there.has(before.typing) ? null : before.typing;
  const flow = { ...before, reader, rows, typing, auto: before.busy.has('auto') ? before.auto : auto, autoSaved: auto, locals: drop(readerKey(reader) === readerKey(before.reader) ? before.locals : holdBacks(before), rows) };
  const { back } = flow.aim;
  if (!back || there.has(back.id)) return only(flow);
  // If its photo is on the way, `shot` says it.
  const step = aimAt(flow, endBack(flow.aim, false));
  return flow.taking?.back === back.id ? step : { ...step, say: { key: 'back.gone' } };
}

function sentOne(before: Flow, { order: { command, key }, ok }: Extract<ScanEvent, { on: 'sent' }>): Flow {
  const busy = new Set(before.busy);
  busy.delete(key);
  const flow = { ...before, busy };
  if (command.do === 'add' || command.do === 'add_photo' || command.do === 'add_title') return { ...flow, locals: sent(flow.locals, localId(command), ok) };
  if (command.do === 'set_title' && ok && flow.typing === command.id) return { ...flow, typing: null };
  // It counted at once. With an error, the last word of the companion counts, because it
  // can have saved the change although its answer was lost.
  if (command.do === 'auto') return ok ? { ...flow, autoSaved: command.on } : { ...flow, auto: flow.autoSaved };
  return flow;
}

/** The user does not want this scan. A row that waits for this back can go to the AI. */
function dropOne(before: Flow, id: string): Step {
  const command = before.locals.get(id)?.command;
  const flow = { ...before, locals: drop(before.locals, [id]) };
  if (command?.do !== 'add_photo' || !flow.rows.includes(command.id)) return only(flow);
  return { flow, send: flow.aim.back?.id === command.id ? [] : free(flow, command.id) };
}

/** What comes after an event. This is the only place that decides it. */
export function step(flow: Flow, event: ScanEvent): Step {
  if (flow.closed) return only(flow);
  switch (event.on) {
    case 'update': return update(flow, event);
    case 'take': return flow.taking ? only(flow) : only({ ...flow, taking: { back: flow.aim.back?.id ?? null, reader: readerKey(flow.reader), cancelled: false } });
    case 'shot': return shot(flow, event);
    case 'no_shot': {
      const back = flow.taking?.cancelled ? null : flow.taking?.back;
      const next = { ...flow, taking: null };
      // The user left this back, and the row waited for its photo.
      const left = back && flow.aim.back?.id !== back && flow.rows.includes(back);
      return { flow: next, send: left ? free(next, back) : [] };
    }
    case 'sent': {
      const next = sentOne(flow, event);
      const { command } = event.order;
      return command.do === 'add_photo' ? afterBack(next, command.id, localId(command), event.ok) : only(next);
    }
    case 'side': return aimAt(flow, pickSide(flow.aim, event.side));
    case 'back': return aimAt({ ...flow, view: 'camera' }, startBack(flow.aim, event.id));
    case 'cancel_back': {
      const { back } = flow.aim;
      const taking = flow.taking && back && flow.taking.back === back.id ? { ...flow.taking, cancelled: true } : flow.taking;
      return aimAt({ ...flow, taking }, endBack(flow.aim, true));
    }
    case 'show': {
      const next = { ...flow, view: event.view, typing: null };
      return event.view === 'summary' ? aimAt(next, endBack(flow.aim, true)) : only(next);
    }
    case 'type': return only({ ...flow, typing: event.id });
    case 'title': {
      const { id, title, newId } = event;
      return id ? order(flow, id, { do: 'set_title', id, title }) : add({ ...flow, typing: null }, { do: 'add_title', id: newId, title }, '');
    }
    case 'ask': return only({ ...flow, asking: flow.asking + 1 });
    case 'answer': return only({ ...flow, asking: flow.asking - 1 });
    case 'pause': return only({ ...flow, held: event.held });
    case 'away': return only({ ...flow, away: event.away });
    case 'auto': return flow.busy.has('auto') ? only(flow) : order({ ...flow, auto: event.to }, 'auto', { do: 'auto', on: event.to });
    case 'command': return order(flow, event.key, event.command);
    case 'drop': return dropOne(flow, event.id);
    case 'again': {
      const local = toSend(flow.locals, event.id);
      if (!local) return only(flow);
      // The row gets this back now, so the camera does not ask for it.
      const same = local.command.do === 'add_photo' && flow.aim.back?.id === local.command.id;
      return add(same ? { ...flow, aim: endBack(flow.aim, false).aim } : flow, local.command, local.photo);
    }
    case 'close': return only({ ...flow, closed: true, locals: new Map() });
  }
}
