/**
 * Chord charts that ship with the app, without audio or lyrics. Installed once into the user's own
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
}

// Chords and beat positions as transcribed by Chordify (136 BPM). Section names are approximate.
const ROXANNE = `title: Roxanne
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

export const BUNDLED_CHARTS: readonly BundledChart[] = [{ id: 'roxanne-police', title: 'Roxanne', artist: 'The Police', version: 1, source: ROXANNE }];

const flagName = (c: BundledChart): string => `bundledChart:${c.id}:v${c.version}`;

/** Creates the library entries of the bundled charts that are still missing. */
export function installBundledCharts(charts: readonly BundledChart[] = BUNDLED_CHARTS): void {
  for (const c of charts) {
    if (getSong(c.id) || getFlag(flagName(c))) continue; // there already, or deleted by the user: leave it
    const entry: StoredSong = { id: c.id, title: c.title, artist: c.artist, source: c.source, updatedAt: 0 };
    saveSong(entry);
    setFlag(flagName(c));
  }
}
