// The camera: `getUserMedia`, and a call for each frame.
//
// The camera API needs a secure origin (HTTPS), so `start` reports "insecure" when
// `navigator.mediaDevices` is missing. The caller decides what reads the frame: a
// barcode detector, the text reader or both.
//
// The camera log keeps the last camera events for the debug view (`;debug=1`).
// It is in the module, so it stays when Home Keeper makes a new tab element.

/**
 * "stopped" means that the user closed the camera before it was open. "busy" means that
 * another app has the camera, and "missing" that there is none.
 */
export type StartResult = 'ok' | 'insecure' | 'denied' | 'busy' | 'missing' | 'unsupported' | 'stopped';

const REFUSED: Record<string, StartResult> = { NotReadableError: 'busy', AbortError: 'busy', NotFoundError: 'missing' };

const LOG_SIZE = 12;
const logStart = Date.now();
const camLog: string[] = [];

/** Add a line to the camera log. */
export function logCam(msg: string): void {
  camLog.push(`${((Date.now() - logStart) / 1000).toFixed(1)}s ${msg}`);
  if (camLog.length > LOG_SIZE) camLog.shift();
}

/** The camera log, oldest line first. */
export function camLogLines(): string[] {
  return [...camLog];
}

/** The name and message of an error, for the camera log. */
function errName(err: unknown): string {
  return err instanceof Error ? `${err.name}: ${err.message}` : String(err);
}

/** True when the page is not secure (an `http://` address), so the browser gives no camera. */
export function cameraNeedsHttps(): boolean {
  return globalThis.isSecureContext === false;
}

/** A playing video whose time does not move for this long has a frozen picture. */
export const FROZEN_MS = 1500;

/**
 * A running camera that calls `onFrame` for a frame, and waits until the call ends
 * before it gives the next frame. It calls `onState` when the picture can stop or start
 * again: a video or track event,
 * or a refused `play()`.
 */
export class Camera {
  readonly video: HTMLVideoElement;
  private stream: MediaStream | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private stopped = true;
  /** Each start and each stop has a new number, so an old loop or event does nothing. */
  private run = 0;
  private starting: Promise<StartResult> | null = null;
  private giveUp: (result: StartResult) => void = () => undefined;
  private playError = '';
  private frames = 0;
  private lastTime = -1;
  private lastMove = 0;
  private frozen = false;
  private readonly counts: Record<string, number> = {};

  constructor(
    private readonly onFrame: (video: HTMLVideoElement) => Promise<void>,
    private readonly intervalMs = 180,
    private readonly onState: () => void = () => undefined,
  ) {
    this.video = document.createElement('video');
    this.video.setAttribute('playsinline', '');
    this.video.muted = true;
    this.video.autoplay = true;
    for (const name of ['pause', 'playing', 'emptied']) {
      this.video.addEventListener(name, () => this.event(`video ${name}`));
    }
  }

  private event(name: string): void {
    if (this.stopped) return;
    this.counts[name] = (this.counts[name] ?? 0) + 1;
    if (name === 'video playing') this.playError = '';
    logCam(name);
    this.onState();
  }

  /** Open the camera. It opens again if its track ended or its picture is frozen. */
  start(): Promise<StartResult> {
    if (!this.starting) {
      // A question for the permission can stay open, so `stop` ends the wait.
      const stopped = new Promise<StartResult>((done) => (this.giveUp = done));
      const opening = Promise.race([this.open(), stopped]).finally(() => {
        if (this.starting === opening) this.starting = null;
      });
      this.starting = opening;
    }
    return this.starting;
  }

  private async open(): Promise<StartResult> {
    if (!this.stopped && !this.ended() && !this.frozen) return 'ok';
    this.end();
    const run = this.run;
    const media = navigator.mediaDevices;
    if (!media?.getUserMedia) return cameraNeedsHttps() ? 'insecure' : 'unsupported';
    let stream: MediaStream;
    try {
      stream = await media.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
      });
    } catch (err) {
      logCam(`getUserMedia ${errName(err)}`);
      if (run !== this.run) return 'stopped';
      return REFUSED[(err as Error | undefined)?.name ?? ''] ?? 'denied';
    }
    if (run !== this.run) {
      logCam('getUserMedia too late');
      stream.getTracks().forEach((track) => track.stop());
      return 'stopped';
    }
    logCam('getUserMedia ok');
    this.stream = stream;
    this.stopped = false;
    this.frozen = false;
    this.lastTime = -1;
    for (const track of stream.getVideoTracks()) {
      for (const name of ['ended', 'mute', 'unmute']) {
        track.addEventListener(name, () => run === this.run && this.event(`track ${name}`));
      }
    }
    this.video.srcObject = this.stream;
    void this.play();
    this.loop(run);
    return 'ok';
  }

  /** Find a frozen picture: the video plays and had a frame, but its time does not move. */
  private checkFrozen(): void {
    const now = Date.now();
    if (this.video.paused || this.video.readyState < 2 || this.video.currentTime !== this.lastTime) {
      this.lastTime = this.video.currentTime;
      this.lastMove = now;
      if (this.frozen) {
        this.frozen = false;
        this.event('video moves');
      }
    } else if (!this.frozen && now - this.lastMove > FROZEN_MS) {
      this.frozen = true;
      this.event('video frozen');
    }
  }

  private loop(run: number): void {
    if (run !== this.run) return;
    this.timer = setTimeout(async () => {
      try {
        this.checkFrozen();
        if (this.video.readyState >= 2) {
          this.frames++;
          await this.onFrame(this.video);
        }
      } catch {
        // A frame that cannot be read is normal: the next frame comes.
      }
      this.loop(run);
    }, this.intervalMs);
  }

  /** Play the video. A refused `play()` goes in the log and calls `onState`. True if it plays. */
  private play(): Promise<boolean> {
    return this.video.play().then(
      () => true,
      (err: unknown) => {
        if (this.stopped) return false;
        this.playError = errName(err);
        logCam(`play() ${this.playError}`);
        this.onState();
        return false;
      },
    );
  }

  /** Play the video again if it is paused, for example after it moved in the page. True if it plays. */
  resume(): Promise<boolean> {
    if (this.stopped) return Promise.resolve(false);
    return this.video.paused ? this.play() : Promise.resolve(true);
  }

  /** True if the camera track ended. Then only a new `start` gives a picture. */
  ended(): boolean {
    const track = this.stream?.getVideoTracks()[0];
    return !this.stopped && (!track || track.readyState === 'ended');
  }

  /** True if the video plays but its picture is frozen. Then only a new `start` can help. */
  isFrozen(): boolean {
    return !this.stopped && this.frozen;
  }

  /** True if the camera runs but the picture does not move. */
  stalled(): boolean {
    return !this.stopped && (this.ended() || this.video.paused || this.frozen);
  }

  /** The camera state as lines of text, for the debug view. */
  debugLines(): string[] {
    const v = this.video;
    const track = this.stream?.getVideoTracks()[0];
    const counts = Object.entries(this.counts).map(([k, n]) => `${k}=${n}`).join(' ');
    return [
      `video: paused=${v.paused} frozen=${this.frozen} ready=${v.readyState} src=${v.srcObject ? 'yes' : 'no'} size=${v.videoWidth}x${v.videoHeight} t=${v.currentTime.toFixed(1)} in page=${v.isConnected}`,
      `track: ${track ? `${track.readyState} muted=${track.muted} enabled=${track.enabled}` : 'none'}`,
      `frames read: ${this.frames}`,
      `events: ${counts || 'none'}`,
      `play error: ${this.playError || 'none'}`,
    ];
  }

  /** True if the camera track has a torch. */
  torchSupported(): boolean {
    const track = this.stream?.getVideoTracks()[0];
    const caps = (track?.getCapabilities?.() ?? {}) as { torch?: boolean };
    return Boolean(caps.torch);
  }

  async setTorch(on: boolean): Promise<void> {
    const track = this.stream?.getVideoTracks()[0];
    await track?.applyConstraints({ advanced: [{ torch: on } as MediaTrackConstraintSet] });
  }

  stop(): void {
    if (!this.stopped) logCam('stop');
    this.starting = null;
    this.end();
    this.giveUp('stopped');
  }

  private end(): void {
    this.run++;
    this.stopped = true;
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
    this.stream?.getTracks().forEach((tr) => tr.stop());
    this.stream = null;
    this.video.srcObject = null;
  }
}
