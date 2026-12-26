import { describe, expect, it } from 'vitest';
import { VideoClock } from '../../src/audio/youtube';

describe('video clock', () => {
  it('extrapolates between two reports, only while playing', () => {
    let t = 10;
    let now = 0;
    const clock = new VideoClock(() => t, () => now);
    expect(clock.time()).toBe(10);
    now = 200;
    expect(clock.time()).toBe(10);
    clock.playing = true;
    clock.rate = 0.5;
    expect(clock.time()).toBeCloseTo(10.1, 5);
    now = 9000; // a stalled video does not run away
    expect(clock.time()).toBeCloseTo(10.5, 5);
    t = 11;
    expect(clock.time()).toBe(11);
  });

  it('trusts the target of a seek until the player catches up', () => {
    let t = 100;
    let now = 0;
    const clock = new VideoClock(() => t, () => now);
    clock.seeked(20);
    expect(clock.time()).toBe(20); // still reports the old time
    t = 20.1;
    now = 100;
    expect(clock.time()).toBeCloseTo(20.1, 5);
  });
});
