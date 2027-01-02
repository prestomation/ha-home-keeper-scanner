import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Camera, FROZEN_MS, camLogLines, logCam } from '../src/camera';

class Track extends EventTarget {
  readyState = 'live';
  muted = false;
  enabled = true;
  stop = vi.fn();
  applyConstraints = vi.fn(async () => undefined);
  getCapabilities = (): object => ({ torch: true });
}
let track: Track;
let time: number;

/** A video that plays. `time` is its position. */
function plays(camera: Camera): void {
  const props = { paused: () => false, readyState: () => 4, currentTime: () => time };
  for (const [name, get] of Object.entries(props)) Object.defineProperty(camera.video, name, { get, configurable: true });
}
function media(getUserMedia?: () => Promise<unknown>): void {
  vi.stubGlobal('navigator', { mediaDevices: getUserMedia ? { getUserMedia } : undefined });
}

beforeEach(() => {
  vi.useFakeTimers();
  track = new Track();
  time = 1;
  const stream = { getVideoTracks: () => [track], getTracks: () => [track] };
  media(async () => stream);
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  Object.defineProperty(HTMLMediaElement.prototype, 'srcObject', { value: null, writable: true, configurable: true });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Camera', () => {
  it('waits for a frame to end before the next frame', async () => {
    let end = (): void => undefined;
    const onFrame = vi.fn(() => new Promise<void>((done) => (end = done)));
    const camera = new Camera(onFrame, 100);
    plays(camera);
    expect(await camera.start()).toBe('ok');
    await vi.advanceTimersByTimeAsync(1000);
    expect(onFrame).toHaveBeenCalledTimes(1);
    end();
    await vi.advanceTimersByTimeAsync(100);
    expect(onFrame).toHaveBeenCalledTimes(2);
  });
  it('goes on after a frame with an error, and stops on stop', async () => {
    const onFrame = vi.fn().mockRejectedValue(new Error('blurred'));
    const camera = new Camera(onFrame, 100);
    plays(camera);
    await camera.start();
    await vi.advanceTimersByTimeAsync(300);
    expect(onFrame).toHaveBeenCalledTimes(3);
    camera.stop();
    await vi.advanceTimersByTimeAsync(1000);
    expect(onFrame).toHaveBeenCalledTimes(3);
    expect(track.stop).toHaveBeenCalled();
  });
  it('tells why there is no camera', async () => {
    const camera = new Camera(async () => undefined);
    media(async () => Promise.reject(new Error('no')));
    expect(await camera.start()).toBe('denied');
    media();
    expect(await camera.start()).toBe('unsupported');
    vi.stubGlobal('isSecureContext', false);
    expect(await camera.start()).toBe('insecure');
  });
  it('finds a frozen picture, and sees that it moves again', async () => {
    const onState = vi.fn();
    const camera = new Camera(async () => undefined, 100, onState);
    plays(camera);
    await camera.start();
    await vi.advanceTimersByTimeAsync(FROZEN_MS + 300);
    expect(camera.isFrozen()).toBe(true);
    expect(camera.stalled()).toBe(true);
    expect(onState).toHaveBeenCalledTimes(1);
    time = 2;
    await vi.advanceTimersByTimeAsync(100);
    expect(camera.stalled()).toBe(false);
  });
  it('turns the camera off if the user closes it while it opens', async () => {
    let give = (_: unknown): void => undefined;
    media(() => new Promise((done) => (give = done)));
    const camera = new Camera(async () => undefined);
    const start = camera.start();
    camera.stop();
    give({ getVideoTracks: () => [track], getTracks: () => [track] });
    expect(await start).toBe('stopped');
    expect(track.stop).toHaveBeenCalledOnce();
    expect(camera.stalled()).toBe(false);
  });
  it('opens 1 camera for 2 starts, and a new one after a stop', async () => {
    const open = vi.fn(async () => ({ getVideoTracks: () => [track], getTracks: () => [track] }));
    media(open);
    const camera = new Camera(async () => undefined);
    expect(await Promise.all([camera.start(), camera.start()])).toEqual(['ok', 'ok']);
    expect(open).toHaveBeenCalledOnce();
    const late = camera.start();
    camera.stop();
    const next = camera.start();
    await late;
    expect(await next).toBe('ok');
    expect(open).toHaveBeenCalledTimes(2);
  });
  it('opens again after the track ended', async () => {
    const open = vi.fn(async () => ({ getVideoTracks: () => [track], getTracks: () => [track] }));
    media(open);
    const camera = new Camera(async () => undefined);
    plays(camera);
    await camera.start();
    expect(await camera.start()).toBe('ok');
    expect(open).toHaveBeenCalledTimes(1);
    track.readyState = 'ended';
    await camera.start();
    expect(open).toHaveBeenCalledTimes(2);
  });
  it('has 1 loop after a stop and a start during a slow frame', async () => {
    const ends: Array<() => void> = [];
    const onFrame = vi.fn(() => new Promise<void>((done) => void ends.push(done)));
    const camera = new Camera(onFrame, 100);
    plays(camera);
    await camera.start();
    await vi.advanceTimersByTimeAsync(100);
    camera.stop();
    await camera.start();
    ends[0]();
    await vi.advanceTimersByTimeAsync(1000);
    expect(onFrame).toHaveBeenCalledTimes(2);
  });
  it.each([['NotReadableError', 'busy'], ['NotFoundError', 'missing'], ['NotAllowedError', 'denied']])(
    'tells why there is no camera: %s',
    async (name, result) => {
      media(() => Promise.reject(new DOMException('x', name)));
      expect(await new Camera(async () => undefined).start()).toBe(result);
    },
  );
  it('ends the wait for the permission when the user closes the scan', async () => {
    media(() => new Promise(() => undefined));
    const camera = new Camera(async () => undefined);
    const start = camera.start();
    camera.stop();
    expect(await start).toBe('stopped');
  });
  it('goes on after an error in onFrame and in onState', async () => {
    const onFrame = vi.fn(() => {
      throw new Error('frame');
    });
    const onState = vi.fn(() => {
      throw new Error('render');
    });
    const camera = new Camera(onFrame, 100, onState);
    plays(camera);
    await camera.start();
    await vi.advanceTimersByTimeAsync(FROZEN_MS + 1000);
    expect(onState).toHaveBeenCalledOnce();
    expect(onFrame.mock.calls.length).toBeGreaterThan(20);
  });
  it('asks for the back camera with no sound', async () => {
    const open = vi.fn(async (_: unknown) => ({ getVideoTracks: () => [track], getTracks: () => [track] }));
    media(open as unknown as () => Promise<unknown>);
    const camera = new Camera(async () => undefined);
    await camera.start();
    expect(open).toHaveBeenCalledWith({
      audio: false,
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
    });
    const { video } = camera;
    expect([video.muted, video.autoplay, video.getAttribute('playsinline')]).toEqual([true, true, '']);
  });
  it('tells about each event of the video and the track, until it stops', async () => {
    const onState = vi.fn();
    const camera = new Camera(async () => undefined, 100, onState);
    camera.video.dispatchEvent(new Event('pause'));
    expect(onState).not.toHaveBeenCalled();
    await camera.start();
    for (const name of ['pause', 'playing', 'emptied']) camera.video.dispatchEvent(new Event(name));
    for (const name of ['ended', 'mute', 'unmute']) track.dispatchEvent(new Event(name));
    track.dispatchEvent(new Event('mute'));
    expect(onState).toHaveBeenCalledTimes(7);
    expect(camera.debugLines()[3]).toBe(
      'events: video pause=1 video playing=1 video emptied=1 track ended=1 track mute=2 track unmute=1',
    );
    camera.stop();
    track.dispatchEvent(new Event('ended'));
    expect(onState).toHaveBeenCalledTimes(7);
  });
  it('tells about a refused play, and plays again', async () => {
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockRejectedValue(new DOMException('tap first', 'NotAllowedError'));
    const onState = vi.fn();
    const camera = new Camera(async () => undefined, 100, onState);
    expect(await camera.resume()).toBe(false);
    expect(play).not.toHaveBeenCalled();
    await camera.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(onState).toHaveBeenCalledTimes(1);
    expect(camera.stalled()).toBe(true);
    expect(camera.debugLines()[4]).toBe('play error: NotAllowedError: tap first');
    play.mockResolvedValue();
    expect(await camera.resume()).toBe(true);
    camera.video.dispatchEvent(new Event('playing'));
    expect(camera.debugLines()[4]).toBe('play error: none');
  });
  it('gives no frame before the video has one', async () => {
    const onFrame = vi.fn(async () => undefined);
    const camera = new Camera(onFrame, 100);
    plays(camera);
    Object.defineProperty(camera.video, 'readyState', { get: () => 1 });
    await camera.start();
    await vi.advanceTimersByTimeAsync(FROZEN_MS + 500);
    expect(onFrame).not.toHaveBeenCalled();
    expect(camera.isFrozen()).toBe(false);
    expect(camera.debugLines()[2]).toBe('frames read: 0');
  });
  it('is not stalled, ended or frozen after a stop', async () => {
    const camera = new Camera(async () => undefined, 100);
    plays(camera);
    await camera.start();
    await vi.advanceTimersByTimeAsync(FROZEN_MS + 300);
    track.readyState = 'ended';
    expect([camera.ended(), camera.isFrozen(), camera.stalled()]).toEqual([true, true, true]);
    camera.stop();
    expect([camera.ended(), camera.isFrozen(), camera.stalled()]).toEqual([false, false, false]);
    expect(camera.video.srcObject).toBeNull();
    expect(camera.debugLines()[1]).toBe('track: none');
  });
  it('keeps the last 12 lines of the log', () => {
    for (let i = 0; i < 20; i++) logCam(`line ${i}`);
    expect(camLogLines()).toHaveLength(12);
    expect(camLogLines()[0]).toMatch(/^\d+\.\ds line 8$/);
  });
  it('uses the light of the camera', async () => {
    const camera = new Camera(async () => undefined);
    expect(camera.torchSupported()).toBe(false);
    await camera.start();
    expect(camera.torchSupported()).toBe(true);
    await camera.setTorch(true);
    expect(track.applyConstraints).toHaveBeenCalledWith({ advanced: [{ torch: true }] });
    expect(camera.debugLines().join('\n')).toContain('track: live');
  });
});
