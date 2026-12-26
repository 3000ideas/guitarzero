/**
 * The YouTube embedded player (official IFrame API) used as a sound source: the video plays from
 * YouTube itself (nothing is downloaded or stored) and its current time drives the grid.
 */

const API_URL = 'https://www.youtube.com/iframe_api';
const LOAD_TIMEOUT_MS = 10_000;
/** After a seek the player may report the old time for a moment: the target is trusted meanwhile. */
const SEEK_SETTLE_MS = 1500;

/** The part of `YT.Player` used here. */
export interface RawPlayer {
  playVideo(): void;
  pauseVideo(): void;
  seekTo(seconds: number, allowSeekAhead: boolean): void;
  getCurrentTime(): number;
  setPlaybackRate(rate: number): void;
  destroy(): void;
}

interface YtNamespace {
  Player: new (el: HTMLElement, options: Record<string, unknown>) => RawPlayer;
}

type YtWindow = Window & { YT?: YtNamespace; onYouTubeIframeAPIReady?: () => void };

/**
 * A steady clock over `getCurrentTime()`, which only advances in steps and lags after a seek:
 * between two reports the time is extrapolated (at most half a second).
 */
export class VideoClock {
  private reported = 0;
  private reportedAt = 0;
  private target: number | null = null;
  private targetAt = 0;
  playing = false;
  rate = 1;

  constructor(private readonly read: () => number, private readonly now: () => number = () => performance.now()) {}

  seeked(sec: number): void {
    this.target = sec;
    this.targetAt = this.now();
    this.reported = sec;
    this.reportedAt = this.targetAt;
  }

  time(): number {
    const t = this.read();
    const now = this.now();
    if (this.target !== null) {
      const near = t >= this.target - 0.3 && t <= this.target + 1;
      if (!near && now - this.targetAt < SEEK_SETTLE_MS) return this.target;
      this.target = null;
    }
    if (t !== this.reported) {
      this.reported = t;
      this.reportedAt = now;
    }
    if (!this.playing) return t;
    return this.reported + Math.min(0.5, ((now - this.reportedAt) / 1000) * this.rate);
  }
}

export interface YouTubeHandlers {
  onPlaying(): void;
  onPaused(): void;
  onEnded(): void;
  /** The video cannot be shown here (removed, blocked for embedding…). */
  onError(code: number): void;
}

export interface YouTubePlayer {
  play(): void;
  pause(): void;
  seek(sec: number): void;
  setRate(rate: number): void;
  time(): number;
  destroy(): void;
}

let apiPromise: Promise<YtNamespace> | null = null;

function loadApi(): Promise<YtNamespace> {
  const w = window as YtWindow;
  if (w.YT?.Player) return Promise.resolve(w.YT);
  if (apiPromise) return apiPromise;
  apiPromise = new Promise<YtNamespace>((resolve, reject) => {
    const script = document.createElement('script');
    const fail = (): void => {
      window.clearTimeout(timer);
      script.remove();
      apiPromise = null; // the next attempt loads it again
      reject(new Error('No se pudo cargar YouTube (¿sin conexión?)'));
    };
    const timer = window.setTimeout(fail, LOAD_TIMEOUT_MS);
    w.onYouTubeIframeAPIReady = () => {
      window.clearTimeout(timer);
      if (w.YT) resolve(w.YT);
      else fail();
    };
    script.src = API_URL;
    script.onerror = fail;
    document.head.appendChild(script);
  });
  return apiPromise;
}

/** Puts the player of `videoId` inside `host` (which it replaces the content of). Resolves when it can be told to play. */
export async function createYouTubePlayer(host: HTMLElement, videoId: string, handlers: YouTubeHandlers): Promise<YouTubePlayer> {
  const yt = await loadApi();
  const mount = document.createElement('div');
  host.replaceChildren(mount);
  return new Promise<YouTubePlayer>((resolve, reject) => {
    let raw: RawPlayer | null = null;
    let ready = false;
    const clock = new VideoClock(() => raw?.getCurrentTime() ?? 0);
    const timer = window.setTimeout(() => {
      raw?.destroy();
      reject(new Error('YouTube no responde'));
    }, LOAD_TIMEOUT_MS);
    raw = new yt.Player(mount, {
      host: 'https://www.youtube-nocookie.com',
      videoId,
      width: '100%',
      height: '100%',
      playerVars: { playsinline: 1, rel: 0, origin: location.origin },
      events: {
        onReady: () => {
          ready = true;
          window.clearTimeout(timer);
          const p = raw as RawPlayer;
          resolve({
            play: () => p.playVideo(),
            pause: () => p.pauseVideo(),
            seek: (sec) => {
              p.seekTo(Math.max(0, sec), true);
              clock.seeked(Math.max(0, sec));
            },
            setRate: (rate) => {
              clock.rate = rate;
              p.setPlaybackRate(rate);
            },
            time: () => clock.time(),
            destroy: () => p.destroy(),
          });
        },
        onStateChange: (e: { data: number }) => {
          // 1 playing, 2 paused, 0 ended; buffering and cued keep the last state.
          if (e.data === 1) {
            clock.playing = true;
            handlers.onPlaying();
          } else if (e.data === 2 || e.data === 0) {
            clock.playing = false;
            if (e.data === 0) handlers.onEnded();
            else handlers.onPaused();
          }
        },
        onPlaybackRateChange: (e: { data: number }) => {
          clock.rate = e.data;
        },
        onError: (e: { data: number }) => {
          window.clearTimeout(timer);
          if (!ready) reject(new Error(`YouTube ${e.data}`));
          handlers.onError(e.data);
        },
      },
    });
  });
}
