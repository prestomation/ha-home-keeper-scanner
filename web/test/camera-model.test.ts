// Random taps, answers of the browser and events of the camera, next to simple books.

import * as fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Camera, FROZEN_MS, type StartResult } from '../src/camera';

const EACH = 100;

class Track extends EventTarget {
  readyState = 'live';
  stops = 0;
  stop = (): void => void this.stops++;
}
interface Question { grant(track: Track): void; refuse(): void }
interface Start { result: StartResult | null }

/** The next action after a quick one comes at once, so no promise ended yet. */
const quick = fc.oneof({ weight: 3, arbitrary: fc.constant(false) }, { weight: 1, arbitrary: fc.constant(true) });
const one = fc.record({
  do: fc.constantFrom('start', 'start', 'stop', 'grant', 'grant', 'grant last', 'refuse', 'end', 'freeze', 'move', 'slow', 'old event'),
  quick,
});
/** A user who taps close and open again, as 1 action, because the order of the 2 matters. */
const again = fc.constant([{ do: 'stop', quick: true }, { do: 'start', quick: false }]);
const actions = fc.array(fc.oneof({ weight: 8, arbitrary: one.map((a) => [a]) }, { weight: 1, arbitrary: again }), { maxLength: 30, size: 'max' });

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  Object.defineProperty(HTMLMediaElement.prototype, 'srcObject', { value: null, writable: true, configurable: true });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function play(actions: Array<{ do: string; quick: boolean }>): Promise<void> {
  const questions: Question[] = [];
  const tracks: Track[] = [];
  const starts: Start[] = [];
  let asked = 0;
  let frames = 0;
  let states = 0;
  let slow = false;
  let reading = 0;
  let last = 'stop';
  let time = 1;
  let moving = true;
  /** The user wants the camera: the last tap was a start. */
  let wanted = false;
  /** The camera of the last answer, until a stop. */
  let live: Track | null = null;
  let settled = true;
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: () => new Promise((done, fail) => {
    asked++;
    questions.push({
      grant: (track) => done({ getVideoTracks: () => [track], getTracks: () => [track] }),
      refuse: () => fail(new DOMException('no', 'NotAllowedError')),
    });
  }) } });
  const onFrame = async (): Promise<void> => {
    frames++;
    if (!slow) return;
    slow = false;
    reading++;
    await new Promise((done) => setTimeout(done, 15 * EACH));
    reading--;
  };
  const camera = new Camera(onFrame, EACH, () => void states++);
  Object.defineProperties(camera.video, {
    paused: { get: () => false }, readyState: { get: () => 4 }, currentTime: { get: () => (moving ? ++time : time) },
  });
  const pass = (ms: number): Promise<unknown> => vi.advanceTimersByTimeAsync(ms);
  const answer = (question: Question | undefined, ok: boolean): void => {
    if (!question) return;
    questions.splice(questions.indexOf(question), 1);
    if (!ok) return question.refuse();
    const track = new Track();
    tracks.push(track);
    moving = true;
    question.grant(track);
  };

  for (const { do: act, quick } of [...actions, { do: 'wait', quick: false }]) {
    const before = { asked, states, good: !!live && !camera.stalled() };
    if (act === 'start') {
      const start: Start = { result: null };
      starts.push(start);
      void camera.start().then((result) => (start.result = result));
      const waits = settled && wanted && !live && starts.slice(0, -1).some((s) => !s.result);
      await pass(0);
      // 1 question at a time, and none if the camera works.
      // After a stop, each start asks again.
      if (last === 'stop') expect(asked).toBe(before.asked + 1);
      else if (settled && (waits || before.good)) expect(asked).toBe(before.asked);
      else if (settled) expect(asked).toBe(before.asked + 1);
      if (asked > before.asked) live = null;
      wanted = true;
    } else if (act === 'stop') {
      camera.stop();
      wanted = false;
      live = null;
      // The camera is off at once, and not only after the next promise.
      if (settled) expect(tracks.every((t) => t.stops > 0)).toBe(true);
    } else if (act.startsWith('grant')) answer(act === 'grant' ? questions[0] : questions.at(-1), true);
    else if (act === 'refuse') answer(questions[0], false);
    else if (act === 'end' && live) live.readyState = 'ended';
    else if (act === 'slow') slow = true;
    else if (act === 'freeze' && live && !reading && !slow) {
      moving = false;
      await pass(FROZEN_MS + 3 * EACH);
      expect(camera.stalled()).toBe(true);
    } else if (act === 'move' && live && !reading && !slow) {
      moving = true;
      await pass(2 * EACH);
      expect(camera.isFrozen()).toBe(false);
    } else if (act === 'old event') {
      for (const track of tracks) if (track !== live && track.stops) track.dispatchEvent(new Event('mute'));
      expect(states).toBe(before.states);
    }
    settled = !quick;
    last = act;
    if (quick) continue;

    await pass(0);
    const on = tracks.filter((t) => t.stops === 0);
    expect(on.length).toBeLessThanOrEqual(1);
    if (!wanted) expect(on).toEqual([]);
    const now = on[0] ?? null;
    if (now && now !== live) expect(camera.stalled()).toBe(false);
    live = now;
    expect(camera.video.srcObject === null).toBe(!live);
    // A start can only wait for an answer of the browser.
    if (!wanted || live || !questions.length) expect(starts.every((s) => s.result)).toBe(true);
    const seen = frames;
    const busy = reading > 0 || slow;
    await pass(10 * EACH);
    // 1 loop, and none with no camera.
    if (live && !busy) expect(frames - seen).toBeGreaterThan(8);
    expect(frames - seen).toBeLessThanOrEqual(live ? 10 : 0);
  }
  camera.stop();
  for (const question of [...questions]) answer(question, true);
  await pass(1000);
  expect(tracks.every((t) => t.stops > 0)).toBe(true);
  expect(starts.every((s) => s.result)).toBe(true);
}

describe('the camera in each order of taps', () => {
  it('has 1 picture at most, and is off after a stop', async () => {
    await fc.assert(fc.asyncProperty(actions, (all) => play(all.flat())), { numRuns: 400 });
  }, 60_000);
});
