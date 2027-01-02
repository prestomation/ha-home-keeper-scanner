// The rules of the scan screen: what it does next, with no page and no timer. Pure functions.

import type { Side } from '../types';
import type { ScanCommand, ScanReader } from './types';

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

/** The scans that are lost if the user leaves now, with the picture that the camera takes. */
export const lostIfLeft = (locals: Locals, taking: boolean): number => locals.size + (taking ? 1 : 0);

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

/** True if a tap on the button gives a picture that somebody can read. */
export function canTake(now: { camera: boolean; taking: boolean; reader: ScanReader; text: ReaderState['at'] }): boolean {
  const { camera, taking, reader, text } = now;
  const noText = text === 'off' || text === 'loading';
  return camera && !taking && !reader.problem && (!noText || (reader.ai && reader.pictures));
}

/** True if the camera must not look now, so that no picture comes that the user does not expect. */
export function mustPause(now: { summary: boolean; typing: boolean; asking: boolean; held: boolean; reader: ScanReader }): boolean {
  return now.summary || now.typing || now.asking || now.held || !!now.reader.problem;
}
