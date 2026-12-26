import { beforeEach, describe, expect, it } from 'vitest';
import { BUNDLED_CHARTS, installBundledCharts } from '../../src/song/bundledCharts';
import { parseSong } from '../../src/song/parser';
import { clearStorage, deleteSong, duplicateSong, getSong, saveSong } from '../../src/song/storage';
import { beatToSec } from '../../src/song/tempo';

beforeEach(() => clearStorage());

describe('bundled charts', () => {
  it('Roxanne parses without errors and keeps the 107 bars of the transcription', () => {
    const { song, errors } = parseSong(BUNDLED_CHARTS[0].source);
    expect(errors.filter((e) => e.severity === 'error')).toEqual([]);
    expect(song.bars).toHaveLength(107);
  });

  it('installs once and does not bring a deleted song back', () => {
    installBundledCharts();
    expect(getSong('roxanne-police')?.source).toBe(BUNDLED_CHARTS[0].source);
    expect(deleteSong('roxanne-police')).toBe(true);
    installBundledCharts();
    expect(getSong('roxanne-police')).toBeNull();
  });
});

describe('Roxanne with its video', () => {
  const chart = BUNDLED_CHARTS[0];

  it('follows the recording: each bar starts where the video plays it', () => {
    const { song } = parseSong(chart.source);
    const videoSec = (bar: number): number => beatToSec(song.tempoSegments, song.bars[bar].startBeat) + (chart.youtube?.offsetSec ?? 0);
    expect(videoSec(1)).toBeCloseTo(1.6, 1); // first chord
    expect(beatToSec(song.tempoSegments, song.bars[106].startBeat + 4) + (chart.youtube?.offsetSec ?? 0)).toBeCloseTo(189.46, 0);
  });

  it('upgrades the untouched first version and leaves an edited one, adding the video version beside it', () => {
    const v1 = chart.legacy![0];
    saveSong({ id: chart.id, title: 'Roxanne', artist: 'The Police', source: v1, updatedAt: 0 });
    installBundledCharts();
    expect(getSong(chart.id)?.source).toBe(chart.source);
    expect(getSong(chart.id)?.youtube?.id).toBe('3T1c7GkzRQQ');
    clearStorage();
    saveSong({ id: chart.id, title: 'Roxanne', artist: 'The Police', source: v1 + '# mío\n', updatedAt: 0 });
    installBundledCharts();
    expect(getSong(chart.id)?.source).toContain('# mío');
    expect(getSong(chart.id)?.youtube).toBeUndefined();
    expect(getSong(`${chart.id}-video`)?.youtube?.id).toBe('3T1c7GkzRQQ');
  });

  it('keeps the video when the editor saves only the text, and copies it to a duplicate', () => {
    installBundledCharts();
    saveSong({ id: chart.id, title: 'Roxanne', artist: 'The Police', source: chart.source, updatedAt: 0 });
    expect(getSong(chart.id)?.youtube?.offsetSec).toBeCloseTo(-0.24, 2);
    expect(duplicateSong(chart.id).youtube?.id).toBe('3T1c7GkzRQQ');
  });
});
