/**
 * «Seguir» (#/follow/:id): a screen to PLAY ALONG with the song. The recording, its YouTube video or the synthesized chords sound
 * and the grid of bars (the same as in the editor: one cell per beat, the chord written where it starts) goes by:
 * the beat that sounds is lit as it plays and the grid scrolls by itself. Player controls:
 * play / pause, back to the start, ±5 s, a position slider and a loop. Click a bar to jump there; drag over
 * several bars (or Shift-click, or the ＋ / − buttons) to select them: that stretch is what plays and loops.
 */
import './follow.css';
import type { Screen, SongBar } from '../../types';
import { parseSong } from '../../song/parser';
import { getSong, saveSong } from '../../song/storage';
import { getTrack } from '../../song/audioStore';
import { beatToSec, secToBeat, songDurationSec } from '../../song/tempo';
import { getAudioContext } from '../../audio/context';
import { BackingTrack } from '../../audio/backing';
import { Metronome } from '../../audio/metronome';
import { renderChordTrack } from '../../audio/chordSynth';
import { createYouTubePlayer, type YouTubePlayer } from '../../audio/youtube';
import { h } from '../dom';

const noop = (): void => undefined;
const START_DELAY_SEC = 0.06;
const COUNTDOWN_SEC = 5;
const COUNTDOWN_KEY = 'gz.followCountdown';
const AUDIO_SPEEDS = [50, 60, 70, 80, 90, 100];
const VIDEO_SPEEDS = [50, 75, 100]; // the ones every YouTube player offers
const VIDEO_NUDGE_SEC = 0.2;

function fmt(sec: number): string {
  const s = Math.max(0, sec);
  return `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
}

/** What the editor grid writes in each beat cell of a bar: the chord where it starts, «·» while it goes on, «–» for a rest. */
export function beatCells(bar: SongBar): string[] {
  const cells: string[] = Array.from({ length: Math.max(1, Math.round(bar.beats)) }, () => '·');
  for (const c of bar.chords) {
    const at = Math.max(0, Math.min(cells.length - 1, Math.floor(c.startBeat - bar.startBeat + 1e-6)));
    cells[at] = c.chord.quality === 'nc' ? (c.chord.name === '-' ? '–' : c.chord.name) : c.chord.name;
  }
  return cells;
}

/**
 * Lays ALL the bars out so that they FILL the `width` × `height` box: tries every column count and keeps the one
 * whose chord text can be biggest (`fontPx`, capped so it never looks huge); the rows share the height equally
 * (`rowPx`). When even the best is too small to read (`fits` false) the grid keeps a minimum size and scrolls.
 */
export function fitGrid(count: number, cells: number, width: number, height: number, gap = 4): { cols: number; rows: number; fontPx: number; rowPx: number; fits: boolean } {
  const MIN_FONT = 9;
  const MAX_FONT = 26;
  let best: { cols: number; rows: number; fontPx: number; rowPx: number } | null = null;
  for (let cols = 1; cols <= Math.max(1, count); cols++) {
    const rows = Math.ceil(count / cols);
    const barW = (width - gap * (cols - 1)) / cols;
    const rowH = (height - gap * (rows - 1)) / rows;
    if (barW <= 0 || rowH <= 0) continue;
    // A chord must fit its cell: barW / cells wide, and (the row minus the little bar number) tall.
    const font = Math.min((barW / cells) * 0.42, (rowH - 11) * 0.45, MAX_FONT);
    if (font < MIN_FONT) continue;
    if (!best || font > best.fontPx + 0.01 || (Math.abs(font - best.fontPx) <= 0.01 && cols > best.cols)) best = { cols, rows, fontPx: font, rowPx: Math.floor(rowH) };
  }
  if (best) return { ...best, fits: true };
  return { cols: 1, rows: Math.max(1, count), fontPx: 0, rowPx: 48, fits: false };
}

export const followScreen: Screen = {
  mount(root: HTMLElement, params: Record<string, string>): () => void {
    const id = params.id ?? '';
    const stored = id ? getSong(id) : null;
    if (!stored) {
      location.replace('#/');
      return noop;
    }
    const { song } = parseSong(stored.source, { id });
    const bars = song.bars;
    const totalSec = songDurationSec(song);
    const ctx = getAudioContext();
    const audioInfo = stored.audio ?? null;
    let disposed = false;

    // ---------------------------------------------------------------- sound
    type Src = 'song' | 'video' | 'chords';
    const youtube = stored.youtube ? { ...stored.youtube } : null;
    let video: YouTubePlayer | null = null;
    let videoLoading: Promise<YouTubePlayer | null> | null = null;
    let videoTimer = 0; // waits for the video to really start
    let videoStarting = false; // asked to play, not playing yet
    let videoMoved = false; // the position was changed here while the video was paused
    let startSeq = 0; // a newer play / pause / seek / source change cancels a pending start
    const tracks: Partial<Record<Src, BackingTrack>> = {};
    const loading: Partial<Record<Src, Promise<BackingTrack | null>>> = {};
    let src: Src = audioInfo ? 'song' : youtube ? 'video' : 'chords';
    const offsetFor = (s: Src): number => (s === 'song' && audioInfo ? audioInfo.offsetSec : s === 'video' && youtube ? youtube.offsetSec : 0);

    function loadTrack(which: Src): Promise<BackingTrack | null> {
      const existing = loading[which];
      if (existing) return existing;
      const p = (async (): Promise<BackingTrack | null> => {
        const track = new BackingTrack(ctx);
        try {
          if (which === 'song') {
            const blob = await getTrack(id);
            if (!blob) throw new Error('No se encontró el archivo de audio en este navegador');
            await track.load(blob);
            track.setGain(audioInfo ? audioInfo.gain : 0.8);
          } else {
            track.loadBuffer(await renderChordTrack(song));
            track.setGain(0.9);
          }
          if (disposed) {
            track.dispose();
            return null;
          }
          tracks[which] = track;
          return track;
        } catch (err) {
          track.dispose();
          console.warn('No se pudo preparar el sonido', err);
          setStatus(which === 'song' ? 'No se pudo cargar el audio de la canción: suenan los acordes.' : 'No se pudo preparar el sonido.');
          delete loading[which];
          return null;
        }
      })();
      loading[which] = p;
      return p;
    }

    // ---------------------------------------------------------------- state
    let playing = false;
    let posSec = 0; // song seconds, kept while paused
    let countTimer = 0;
    let counting = false;
    let rate = 1; // playback speed (1 = as recorded; the pitch follows it)
    let baseWall = 0; // AudioContext time at which `baseSec` is heard
    let baseSec = 0;
    let range: { a: number; b: number } | null = null; // inclusive bar indices
    let anchor = 0;
    let dragging = false;
    let moved = false;
    let raf = 0;
    let shownBar = -2;
    let shownCell = '';

    const barStart = (i: number): number => beatToSec(song.tempoSegments, bars[i].startBeat);
    const barEnd = (i: number): number => beatToSec(song.tempoSegments, bars[i].startBeat + bars[i].beats);
    const currentSec = (): number => {
      if (!playing) return posSec;
      if (src === 'video') return video ? Math.max(0, Math.min(totalSec, video.time() - offsetFor('video'))) : posSec;
      return Math.min(totalSec, baseSec + Math.max(0, ctx.currentTime - baseWall) * rate);
    };
    const barAt = (sec: number): number => {
      const beat = secToBeat(song.tempoSegments, sec);
      for (let i = bars.length - 1; i >= 0; i--) if (beat >= bars[i].startBeat - 1e-6) return i;
      return 0;
    };
    const loopEnd = (): number => (range ? barEnd(range.b) : totalSec);
    const loopStart = (): number => (range ? barStart(range.a) : 0);

    // ---------------------------------------------------------------- UI
    const statusEl = h('div.follow-status.muted.small', { role: 'status' });
    function setStatus(text: string): void {
      statusEl.textContent = text;
    }

    const playBtn = h('button.btn.btn-primary.follow-play', { type: 'button', onclick: () => void togglePlay() }, '▶ Escuchar') as HTMLButtonElement;
    const skipBtn = (label: string, title: string, fn: () => void): HTMLButtonElement => h('button.btn.btn-sm', { type: 'button', title, 'aria-label': title, onclick: fn }, label) as HTMLButtonElement;
    const rewindBtn = skipBtn('⏮ Inicio', 'Volver al principio (del tramo elegido, o de la canción)', () => seek(loopStart()));
    const backBtn = skipBtn('−5 s', 'Retroceder 5 segundos', () => seek(currentSec() - 5));
    const forwardBtn = skipBtn('+5 s', 'Adelantar 5 segundos', () => seek(currentSec() + 5));
    const prevBarBtn = skipBtn('◀', 'Compás anterior', () => seek(barStart(Math.max(0, barAt(currentSec()) - 1))));
    const nextBarBtn = skipBtn('▶', 'Compás siguiente', () => seek(barStart(Math.min(bars.length - 1, barAt(currentSec()) + 1))));
    const timeEl = h('span.follow-time', null, '0:00 / 0:00');
    const seekEl = h('input', { type: 'range', min: '0', max: String(Math.max(1, Math.round(totalSec * 20) / 20)), step: '0.05', value: '0', class: 'follow-seek', 'aria-label': 'Posición' }) as HTMLInputElement;
    seekEl.addEventListener('input', () => seek(Number(seekEl.value)));
    let countdownOn = true;
    try {
      countdownOn = localStorage.getItem(COUNTDOWN_KEY) !== '0';
    } catch {
      /* default on */
    }
    const countdownBtn = h('button.btn.btn-sm.follow-chip.follow-countdown', { type: 'button', 'aria-pressed': String(countdownOn), title: 'Cuenta atrás de 5 segundos (con clics) antes de que empiece la música', onclick: () => {
      countdownOn = !countdownOn;
      countdownBtn.setAttribute('aria-pressed', String(countdownOn));
      countdownBtn.classList.toggle('is-on', countdownOn);
      try {
        localStorage.setItem(COUNTDOWN_KEY, countdownOn ? '1' : '0');
      } catch {
        /* not remembered */
      }
    } }, `⏱ Cuenta atrás ${COUNTDOWN_SEC} s`) as HTMLButtonElement;
    countdownBtn.classList.toggle('is-on', countdownOn);
    const countOverlay = h('div.follow-count', { role: 'status', 'aria-live': 'polite' });
    countOverlay.hidden = true;
    const loopBox = h('input', { type: 'checkbox', checked: true, 'aria-label': 'Bucle' }) as HTMLInputElement;
    const loopLabel = h('label.follow-chip.btn.btn-sm', { title: 'Bucle: al llegar al final del tramo elegido (o de la canción) vuelve a empezar' }, loopBox, h('span', null, '🔁 Bucle'));
    loopLabel.classList.toggle('is-on', loopBox.checked);
    loopBox.addEventListener('change', () => loopLabel.classList.toggle('is-on', loopBox.checked));
    const srcSel = h('select.follow-src', { 'aria-label': 'Qué suena' }, audioInfo ? h('option', { value: 'song' }, 'Canción original') : null, youtube ? h('option', { value: 'video' }, 'Vídeo de YouTube') : null, h('option', { value: 'chords' }, 'Acordes sintetizados')) as HTMLSelectElement;
    const speedSel = h('select.follow-speed', { 'aria-label': 'Velocidad', title: 'Velocidad: más lento para practicar' }) as HTMLSelectElement;
    function fillSpeeds(): void {
      const list = src === 'video' ? VIDEO_SPEEDS : AUDIO_SPEEDS;
      const want = Math.round(rate * 100);
      const pick = list.reduce((a, b) => (Math.abs(b - want) < Math.abs(a - want) ? b : a));
      speedSel.replaceChildren(...list.map((pct) => h('option', { value: String(pct) }, `${pct} %`)));
      speedSel.value = String(pick);
      rate = pick / 100;
    }
    fillSpeeds();
    speedSel.addEventListener('change', () => {
      const was = playing;
      const at = currentSec();
      rate = Number(speedSel.value) / 100;
      if (src === 'video') video?.setRate(rate);
      else if (was) void startAt(at);
    });
    const speedLabel = speedSel;
    srcSel.value = src;
    srcSel.addEventListener('change', () => void changeSource(srcSel.value as Src));
    const selInfo = h('span.follow-selinfo.muted.small', null, '');
    const titleEl = h('strong.follow-title', null, song.title || 'Canción');
    const sourceMenu = h('details.follow-menu', null, h('summary.btn.btn-sm', { title: 'Qué suena' }, '⋯'), h('div.follow-menu-body', null, h('label', null, h('span.muted.small', null, 'Qué suena'), srcSel)));
    const menuBody = sourceMenu.querySelector('.follow-menu-body') as HTMLElement;
    sourceMenu.hidden = !audioInfo && !youtube;
    const videoHost = h('div.follow-video-host');
    const nudge = (delta: number): void => {
      if (!youtube) return;
      youtube.offsetSec = Math.round((youtube.offsetSec + delta) * 100) / 100;
      const latest = getSong(id);
      if (latest) saveSong({ ...latest, youtube: { ...youtube } });
      refresh(true);
    };
    const syncRow = h('div.follow-row.follow-sync', null, h('span.muted.small', null, '¿Acordes desfasados?'), skipBtn('Antes', 'Los acordes se encienden antes', () => nudge(-VIDEO_NUDGE_SEC)), skipBtn('Después', 'Los acordes se encienden después', () => nudge(VIDEO_NUDGE_SEC)));
    menuBody.appendChild(syncRow);
    const videoPanel = h('div.follow-video', null, videoHost);
    videoPanel.hidden = src !== 'video';
    syncRow.hidden = src !== 'video';
    const moreBtn = skipBtn('＋ compás', 'Añadir un compás al final del tramo', () => grow(1));
    const lessBtn = skipBtn('− compás', 'Quitar un compás del final del tramo', () => grow(-1));
    const clearBtn = skipBtn('✕ Quitar tramo', 'Quitar la selección: suena la canción entera', () => setRange(null));
    const rangeRow = h('div.follow-row.follow-rangerow', null, selInfo, moreBtn, lessBtn, clearBtn);
    rangeRow.hidden = true;
    const controls = h(
      'div.follow-controls',
      null,
      h('div.follow-row.follow-toolbar', null, titleEl, playBtn, h('div.follow-group', null, rewindBtn, backBtn, forwardBtn), h('div.follow-group', null, prevBarBtn, h('span.follow-group-label', null, 'Compás'), nextBarBtn), h('span.follow-sep'), loopLabel, countdownBtn, h('label.follow-speedbox', { title: 'Velocidad: más lento para practicar' }, h('span', null, 'Velocidad'), speedLabel), sourceMenu),
      h('div.follow-row', null, timeEl, seekEl),
      rangeRow,
      statusEl,
    );

    const grid = h('div.follow-grid', { role: 'list' }) as HTMLDivElement;
    const barEls: HTMLElement[] = [];
    let prevSection: string | null = null;
    const cellEls: HTMLElement[][] = [];
    bars.forEach((bar, i) => {
      const cells = beatCells(bar).map((value) => {
        const kind = value === '·' ? 'is-hold' : value === '–' ? 'is-rest' : 'is-chord';
        return h('div.follow-cell', { class: `${kind}${value.length > 4 ? ' is-long' : ''}` }, h('span.follow-chord', null, value));
      });
      cellEls.push(cells);
      const el = h(
        'div.follow-bar',
        { role: 'listitem', dataset: { i: String(i) }, 'aria-label': `Compás ${i + 1}`, style: `--cells:${cells.length}` },
        h('div.follow-bar-top', null, h('span.follow-bar-num', null, String(i + 1)), bar.section !== null && bar.section !== prevSection ? h('span.follow-bar-sec', null, bar.section) : null),
        h('div.follow-cells', null, cells),
      );
      prevSection = bar.section;
      barEls.push(el);
      grid.appendChild(el);
    });

    const screen = h('main.screen.follow', null, controls, h('div.follow-body', null, grid, videoPanel), countOverlay);
    root.appendChild(screen);

    // ---------------------------------------------------------------- selection
    function paintRange(): void {
      barEls.forEach((el, i) => el.classList.toggle('in-range', !!range && i >= range.a && i <= range.b));
      selInfo.textContent = range
        ? range.a === range.b
          ? `Compás ${range.a + 1} elegido${loopBox.checked ? ': se repite' : ''}`
          : `Compases ${range.a + 1}–${range.b + 1} elegidos${loopBox.checked ? ': se repiten' : ''}`
        : '';
      rangeRow.hidden = !range;
      lessBtn.disabled = !range || range.a === range.b;
      requestAnimationFrame(() => fit());
    }

    function setRange(next: { a: number; b: number } | null): void {
      range = next ? { a: Math.max(0, Math.min(next.a, next.b)), b: Math.min(bars.length - 1, Math.max(next.a, next.b)) } : null;
      paintRange();
      if (playing && range) {
        const cur = currentSec();
        if (cur < barStart(range.a) || cur >= barEnd(range.b)) seek(barStart(range.a));
      }
    }

    function grow(delta: number): void {
      if (!range) return;
      setRange({ a: range.a, b: Math.max(range.a, Math.min(bars.length - 1, range.b + delta)) });
    }

    function barFromEvent(ev: PointerEvent): number | null {
      const el = (document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null)?.closest('.follow-bar') as HTMLElement | null;
      return el && el.dataset.i !== undefined ? Number(el.dataset.i) : null;
    }

    grid.addEventListener('pointerdown', (ev) => {
      const i = barFromEvent(ev);
      if (i === null) return;
      if (ev.shiftKey && range) {
        setRange({ a: Math.min(range.a, i), b: Math.max(range.b, i) });
        return;
      }
      dragging = true;
      moved = false;
      anchor = i;
    });
    grid.addEventListener('pointermove', (ev) => {
      if (!dragging) return;
      const i = barFromEvent(ev);
      if (i === null || (i === anchor && !moved)) return;
      moved = true;
      setRange({ a: anchor, b: i });
    });
    const endDrag = (ev: PointerEvent): void => {
      if (!dragging) return;
      dragging = false;
      if (moved) {
        if (range) seek(barStart(range.a));
        return;
      }
      const i = barFromEvent(ev);
      if (i === null) return;
      setRange({ a: i, b: i });
      seek(barStart(i));
    };
    window.addEventListener('pointerup', endDrag);
    window.addEventListener('pointercancel', () => {
      dragging = false;
    });
    grid.style.touchAction = 'pan-y';

    // ---------------------------------------------------------------- playback
    async function ensureTrack(): Promise<BackingTrack | null> {
      const track = tracks[src] ?? (await loadTrack(src));
      if (track || src === 'chords') return track;
      // The recording is missing: fall back to the synthesized chords.
      src = 'chords';
      srcSel.value = 'chords';
      return tracks.chords ?? (await loadTrack('chords'));
    }

    function setPlayingUi(on: boolean): void {
      playing = on;
      playBtn.textContent = on ? '⏸ Pausa' : '▶ Escuchar';
      playBtn.classList.toggle('is-playing', on);
      cancelAnimationFrame(raf);
      if (on) raf = requestAnimationFrame(tick);
      else refresh(true);
    }

    function loadVideo(): Promise<YouTubePlayer | null> {
      if (videoLoading) return videoLoading;
      videoLoading = createYouTubePlayer(videoHost, youtube?.id ?? '', {
        onPlaying: () => {
          if (disposed || src !== 'video') return;
          window.clearTimeout(videoTimer);
          cancelCount(); // started from the video itself during the countdown
          setStatus('');
          // Started with the video's own button: go where the app is, at the chosen speed.
          if (!videoStarting && videoMoved) video?.seek(posSec + offsetFor('video'));
          videoStarting = false;
          videoMoved = false;
          video?.setRate(rate);
          setPlayingUi(true);
        },
        onPaused: () => {
          if (disposed || src !== 'video' || !playing) return;
          videoMoved = false;
          posSec = currentSec();
          setPlayingUi(false);
        },
        onEnded: () => {
          if (disposed || src !== 'video') return;
          if (loopBox.checked) void startAt(loopStart());
          else {
            posSec = loopStart();
            setPlayingUi(false);
          }
        },
        onError: () => void videoFailed(),
      })
        .then((player) => {
          if (disposed) {
            player.destroy();
            return null;
          }
          video = player;
          player.setRate(rate);
          return player;
        })
        .catch((err) => {
          console.warn('No se pudo preparar el vídeo', err);
          videoLoading = null; // choosing the video again retries
          void videoFailed();
          return null;
        });
      return videoLoading;
    }

    /** The video cannot be used (offline, blocked…): the synthesized chords take over. */
    async function videoFailed(): Promise<void> {
      if (disposed || src !== 'video') return;
      window.clearTimeout(videoTimer);
      video?.destroy();
      video = null;
      videoLoading = null;
      videoStarting = false;
      await changeSource('chords');
      srcSel.value = 'chords';
      setStatus('No se puede usar el vídeo de YouTube ahora: suenan los acordes.');
    }

    async function startVideo(sec: number): Promise<void> {
      const seq = ++startSeq;
      videoStarting = true;
      if (!playing) playBtn.textContent = '✕ Cancelar';
      const player = await loadVideo();
      if (!player || disposed || seq !== startSeq || src !== 'video') return;
      posSec = Math.max(0, Math.min(totalSec, sec));
      player.seek(posSec + offsetFor('video'));
      player.setRate(rate);
      player.play();
      window.clearTimeout(videoTimer);
      if (!playing) {
        // Some phones only let a video start from a tap on the video itself.
        videoTimer = window.setTimeout(() => {
          if (!playing && !disposed && src === 'video') setStatus('Si sale un anuncio, espera o sáltalo. Si no arranca, toca ▶ dentro del vídeo.');
        }, 2500);
      }
    }

    async function startAt(sec: number): Promise<void> {
      if (src === 'video') return startVideo(sec);
      const seq = ++startSeq;
      const track = await ensureTrack();
      if (!track || disposed || seq !== startSeq) return;
      try {
        await ctx.resume();
      } catch {
        /* the browser refuses until a gesture: play was one */
      }
      if (seq !== startSeq) return;
      posSec = Math.max(0, Math.min(totalSec, sec));
      baseSec = posSec;
      baseWall = ctx.currentTime + START_DELAY_SEC;
      track.start(baseWall, posSec + offsetFor(src), rate);
      setPlayingUi(true);
    }

    function stopSound(): void {
      startSeq++;
      videoStarting = false;
      for (const t of Object.values(tracks)) t?.stop();
      window.clearTimeout(videoTimer);
      video?.pause();
    }

    function pause(): void {
      if (playing) posSec = currentSec();
      stopSound();
      setPlayingUi(false);
    }

    const metronome = new Metronome(ctx);

    function cancelCount(): void {
      if (!counting) return;
      counting = false;
      window.clearTimeout(countTimer);
      metronome.clear();
      countOverlay.hidden = true;
      playBtn.textContent = '▶ Escuchar';
    }

    /** 5, 4, 3, 2, 1 with a click each second, then the music. */
    async function countThenStart(from: number): Promise<void> {
      try {
        await ctx.resume();
      } catch {
        /* a tap is a gesture; ignore */
      }
      counting = true;
      playBtn.textContent = '✕ Cancelar';
      const t0 = ctx.currentTime + 0.1;
      for (let k = 0; k < COUNTDOWN_SEC; k++) metronome.scheduleClick(t0 + k, k === COUNTDOWN_SEC - 1);
      let n = COUNTDOWN_SEC;
      const step = (): void => {
        if (!counting || disposed) return;
        if (n === 0) {
          counting = false;
          countOverlay.hidden = true;
          playBtn.textContent = '▶ Escuchar';
          void startAt(from);
          return;
        }
        countOverlay.textContent = String(n);
        countOverlay.hidden = false;
        n--;
        countTimer = window.setTimeout(step, 1000);
      };
      step();
    }

    async function togglePlay(): Promise<void> {
      if (counting) {
        cancelCount();
        return;
      }
      if (playing || videoStarting) {
        pause();
        return;
      }
      let from = posSec;
      if (range && (from < barStart(range.a) || from >= barEnd(range.b) - 0.05)) from = barStart(range.a);
      else if (!range && from >= totalSec - 0.05) from = 0;
      if (countdownOn) await countThenStart(from);
      else await startAt(from);
    }

    function seek(sec: number): void {
      cancelCount();
      const target = Math.max(0, Math.min(totalSec, sec));
      if (playing) void startAt(target);
      else {
        if (videoStarting) stopSound();
        videoMoved = true;
        playBtn.textContent = '▶ Escuchar';
        posSec = target;
        refresh(true);
      }
    }

    async function changeSource(next: Src): Promise<void> {
      const was = playing;
      const at = currentSec();
      if (was) pause();
      else stopSound();
      src = next;
      videoPanel.hidden = src !== 'video';
      syncRow.hidden = src !== 'video';
      fillSpeeds();
      if (src === 'video') void loadVideo();
      if (was) await startAt(at);
    }

    function tick(): void {
      if (!playing || disposed) return;
      const sec = currentSec();
      const end = loopEnd();
      if (sec >= end - 0.005) {
        if (loopBox.checked) {
          void startAt(loopStart());
          if (src === 'video') raf = requestAnimationFrame(tick); // no new «playing» event may come
          return;
        }
        posSec = range ? barStart(range.a) : 0;
        pause();
        return;
      }
      refresh(false);
      raf = requestAnimationFrame(tick);
    }

    // ---------------------------------------------------------------- display
    function refresh(force: boolean): void {
      const sec = currentSec();
      timeEl.textContent = `${fmt(sec)} / ${fmt(totalSec)}`;
      if (document.activeElement !== seekEl) seekEl.value = String(sec);
      const bi = barAt(sec);
      if (force || bi !== shownBar) {
        if (shownBar >= 0 && barEls[shownBar]) barEls[shownBar].classList.remove('is-now');
        shownBar = bi;
        const el = barEls[bi];
        if (el) {
          el.classList.add('is-now');
          const top = el.offsetTop - grid.offsetTop;
          const rel = top - grid.scrollTop;
          if (rel < grid.clientHeight * 0.1 || rel > grid.clientHeight * 0.6) grid.scrollTo({ top: Math.max(0, top - grid.clientHeight * 0.3), behavior: force ? 'auto' : 'smooth' });
        }
      }
      // The beat that sounds: one cell lit at a time, only while it plays (paused: none).
      const bar = bars[bi];
      let key = '';
      if (bar && playing) {
        const beat = secToBeat(song.tempoSegments, sec) - bar.startBeat;
        const cell = Math.max(0, Math.min(cellEls[bi].length - 1, Math.floor(beat + 1e-6)));
        key = `${bi}:${cell}`;
      }
      if (force || key !== shownCell) {
        if (shownCell) {
          const [b0, c0] = shownCell.split(':').map(Number);
          cellEls[b0]?.[c0]?.classList.remove('is-playing');
        }
        shownCell = key;
        if (key) {
          const [b1, c1] = key.split(':').map(Number);
          cellEls[b1]?.[c1]?.classList.add('is-playing');
        }
      }
    }

    function onKey(ev: KeyboardEvent): void {
      const t = ev.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA')) return;
      if (ev.code === 'Space') {
        ev.preventDefault();
        void togglePlay();
      } else if (ev.key === 'ArrowLeft') seek(currentSec() - 5);
      else if (ev.key === 'ArrowRight') seek(currentSec() + 5);
    }
    document.addEventListener('keydown', onKey);

    /** Sizes the bars so that the whole song is on screen at once (no scrolling) whenever it can be read. */
    function fit(): void {
      if (disposed || bars.length === 0) return;
      const w = grid.clientWidth;
      const hgt = grid.clientHeight;
      if (w <= 0 || hgt <= 0) return;
      const cells = Math.max(1, Math.round(bars[0].beats));
      const f = fitGrid(bars.length, cells, w - 6, hgt - 6);
      if (f.fits) {
        grid.classList.remove('is-scroll');
        grid.style.setProperty('--cols', String(f.cols));
        grid.style.setProperty('--rows', String(f.rows));
        grid.style.setProperty('--row-h', `${f.rowPx}px`);
        grid.style.setProperty('--fs', `${f.fontPx.toFixed(1)}px`);
      } else {
        grid.classList.add('is-scroll');
        const cols = Math.max(1, Math.floor((w - 8) / 150));
        grid.style.setProperty('--cols', String(cols));
        grid.style.setProperty('--fs', '16px');
      }
    }
    const fitObserver = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => fit()) : null;
    fitObserver?.observe(grid);
    window.addEventListener('resize', fit);

    paintRange();
    refresh(true);
    fit();
    if (src === 'video') void loadVideo();
    if (bars.length === 0) setStatus('Esta canción no tiene compases.');
    else if (audioInfo) void loadTrack('song'); // decode ahead of the first tap

    return () => {
      disposed = true;
      window.clearTimeout(countTimer);
      metronome.clear();
      fitObserver?.disconnect();
      window.removeEventListener('resize', fit);
      cancelAnimationFrame(raf);
      stopSound();
      video?.destroy();
      for (const t of Object.values(tracks)) t?.dispose();
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerup', endDrag);
    };
  },
};
