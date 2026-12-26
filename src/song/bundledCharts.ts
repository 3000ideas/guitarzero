/**
 * Chord charts that ship with the app, without audio or lyrics (they may point at a YouTube video). Installed once into the user's own
 * library (editable); a deleted one is not brought back. The user can add their own audio later.
 */
import type { StoredSong } from '../types';
import { getFlag, getSong, saveSong, setFlag } from './storage';

export interface BundledChart {
  id: string;
  title: string;
  artist: string;
  version: number;
  source: string;
  youtube?: { id: string; offsetSec: number };
  /** Earlier texts of this chart. */
  legacy?: string[];
}

// Chords, beat times and sections as transcribed by Chordify from the official video.
/** First published text (one fixed tempo): an installed copy that still has exactly this is upgraded. */
const ROXANNE_V1 = `title: Roxanne
artist: The Police
tempo: 136
time: 4/4
strum: D-D-D-D-

# Acordes según la transcripción de Chordify. Las secciones son aproximadas.

[Intro]
- . . . | Gm . . . | Gm . . . | Gm . . . |
Dm . . . | Ebmaj7 . . . | Dm . . . | Cm . . . |
F . . . |
[Estrofa]
Gm . . . | Gm . . . | Gm . . . | Fm . . Dm |
Ebmaj7 . . . | Dm . . . | Cm . . . | F . . . |
Gm . . . | Gm . . . | Gm . . . | F . . . |
Ebmaj7 . . . | Dm . . . | Cm . . . | F . . . |
Gm . . . | Gm . . . |
[Estribillo]
Gm . Cm . | C F . . | F Gm . . | Gm . . . |
Gm Cm . . | Cm F . . | Gm . . . | Gm . . . |
Bbmaj7 . . . | Bb . . . | F . . . | F . . . |
Gm . . . | Gm . . . | Bbmaj7 . . . | Bbmaj7 . . Bb |
F . . . | F . . . | Gm . . . | Gm . . . |
Gm . . . | Gm . . . | Gm . . . |
[Estrofa 2]
Gm . . . | Gm . . . | F . . . | Ebmaj7 . . . |
Dm . . . | Cm . . C | F . . . | Gm . . . |
Gm . . . | Gm . . . | F . . . | Ebmaj7 . Gmaj7 . |
Dm . . . | Cm . . . | F . . . | Gm . . . |
Gm . . . |
[Estribillo 2]
Gm Cm . . | F . . . | Gm . . . | Gm . . . |
C . . . | F . . . | Gm . . . | Gm . . . |
[Final]
Bb . . . | Bb . . . | F . . . | F . . . | Gm . . . | Gm . . . |
Bb . . . | Bb . . . | F . . . | F . . . | Gm . . . | Gm . . . |
Bb . . . | Bb . . . | F . . . | F . . . | Gm . . . | Gm . . . |
Bb . . . | Bb . . . | F . . . | F . . . | Gm . . . | Gm . . . |
Bb . . . | Bb . . . | F . . . | F . . . | Gm . . . | Gm . . . |
Bb . . . | Bb . . . |
`;

const ROXANNE = `title: Roxanne
artist: The Police
tempo: 132
time: 4/4
strum: D-D-D-D-

# Acordes, tiempos y partes según la transcripción de Chordify del vídeo oficial.

[Intro]
tempo: 130.43
- . . . |
tempo: 131.15
Gm . . . | Gm . . . | Gm . . . | Dm . . . |
tempo: 132.60
Ebmaj7 . . . | Dm . . . | Cm . . . | F . . . |
tempo: 131.15
Gm . . . | Gm . . . |
[Estrofa]
tempo: 133.33
Gm . . . | Fm . . Dm | Ebmaj7 . . . | Dm . . . |
tempo: 131.51
Cm . . . | F . . . | Gm . . . | Gm . . . |
tempo: 133.33
Gm . . . | F . . . | Ebmaj7 . . . | Dm . . . |
tempo: 135.59
Cm . . . | F . . . | Gm . . . | Gm . . . |
[Estribillo]
tempo: 134.45
Gm . Cm . | C F . . | F Gm . . | Gm . . . |
tempo: 127.66
Gm Cm . . | Cm F . . | Gm . . . | Gm . . . |
tempo: 137.54
Bbmaj7 . . . | Bb . . . | F . . . | F . . . |
tempo: 137.93
Gm . . . | Gm . . . | Bbmaj7 . . . | Bbmaj7 . . Bb |
tempo: 135.21
F . . . | F . . . | Gm . . . | Gm . . . |
[Estrofa 2]
tempo: 133.70
Gm . . . | Gm . . . | Gm . . . | Gm . . . |
tempo: 133.33
Gm . . . | F . . . | Ebmaj7 . . . | Dm . . . |
tempo: 132.96
Cm . . C | F . . . | Gm . . . | Gm . . . |
tempo: 134.08
Gm . . . | F . . . | Ebmaj7 . Gmaj7 . | Dm . . . |
tempo: 132.96
Cm . . . | F . . . | Gm . . . | Gm . . . |
[Estribillo 2]
tempo: 134.45
Gm Cm . . | F . . . | Gm . . . | Gm . . . |
tempo: 136.36
C . . . | F . . . | Gm . . . | Gm . . . |
tempo: 137.93
Bb . . . | Bb . . . | F . . . | F . . . |
tempo: 138.73
Gm . . . | Gm . . . | Bb . . . | Bb . . . |
tempo: 139.13
F . . . | F . . . | Gm . . . | Gm . . . |
tempo: 139.53
Bb . . . | Bb . . . | F . . . | F . . . |
tempo: 140.35
Gm . . . | Gm . . . | Bb . . . | Bb . . . |
tempo: 139.94
F . . . | F . . . | Gm . . . | Gm . . . |
tempo: 139.94
Bb . . . | Bb . . . | F . . . | F . . . |
tempo: 142.01
Gm . . . | Gm . . . |
[Final]
tempo: 141.18
Bb . . . | Bb . . . |
`;

export const BUNDLED_CHARTS: readonly BundledChart[] = [
  { id: 'roxanne-police', title: 'Roxanne', artist: 'The Police', version: 2, source: ROXANNE, legacy: [ROXANNE_V1], youtube: { id: '3T1c7GkzRQQ', offsetSec: -0.24 } },
];

const flagName = (c: BundledChart, version: number = c.version): string => `bundledChart:${c.id}:v${version}`;

/** Was some version of this chart installed before (so a missing song means the user deleted it)? */
const installedBefore = (c: BundledChart): boolean => Array.from({ length: c.version }, (_, i) => i + 1).some((v) => getFlag(flagName(c, v)));

/** Creates the library entries of the bundled charts that are still missing, and brings untouched old ones up to date. */
export function installBundledCharts(charts: readonly BundledChart[] = BUNDLED_CHARTS): void {
  for (const c of charts) {
    const existing = getSong(c.id);
    if (existing) {
      if (getFlag(flagName(c))) continue;
      if (existing.source === c.source || c.legacy?.includes(existing.source)) {
        saveSong({ ...existing, source: c.source, youtube: existing.youtube ?? c.youtube });
      } else {
        // Edited by the user: kept as it is (its timing would not match the video); the video version is added beside it.
        const title = `${c.title} (vídeo)`;
        saveSong({ id: `${c.id}-video`, title, artist: c.artist, source: c.source.replace(/^title:.*$/m, `title: ${title}`), updatedAt: 0, youtube: c.youtube });
      }
    } else {
      if (installedBefore(c)) continue; // deleted by the user: leave it deleted
      const entry: StoredSong = { id: c.id, title: c.title, artist: c.artist, source: c.source, updatedAt: 0, youtube: c.youtube };
      saveSong(entry);
    }
    setFlag(flagName(c));
  }
}
