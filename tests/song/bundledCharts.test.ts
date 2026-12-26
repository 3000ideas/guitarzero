import { beforeEach, describe, expect, it } from 'vitest';
import { BUNDLED_CHARTS, installBundledCharts } from '../../src/song/bundledCharts';
import { parseSong } from '../../src/song/parser';
import { clearStorage, deleteSong, getSong } from '../../src/song/storage';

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
